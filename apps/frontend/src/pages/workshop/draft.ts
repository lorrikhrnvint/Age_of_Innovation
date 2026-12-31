// 派系工坊的草稿（12-10 起）。
//  - 表单里正在改的那一个（draft）：放在页面外面（一个 zustand 仓库）而不是页面自己的 useState 里，
//    点"试玩"会离开派系工坊、页面被拆掉，放在这里，从试玩回来时填到一半的内容还在。
//  - 草稿（drafts）：表单里改出来、还没存到服务器上的派系，存在这个浏览器里（localStorage），刷新、关掉网页都不丢，可以有好几份。
//    派系工坊首页和服务器上的派系一起列出来；别人看不到。存到服务器上以后，这一份草稿就去掉。
//    什么时候算草稿：新的派系（不是从服务器上打开的）改得和空白的不一样了；从服务器上打开的派系改得和服务器上那一份不一样了。
//    改回原样，草稿也就去掉。
//  - 草稿里刚选、还没传到服务器上的派系板图，也存在浏览器里（另一项），刷新以后还在
import { create } from "zustand";
import { canonicalJson, emptyRecord, normalizeRecord, recordId, validateRecord, type FactionRecord } from "@aoi/community";
import { useAccount } from "../../app/account.ts";
import { navigate } from "../../app/router.ts";
import { artToUpload, keepLocalArt } from "../../aoi/customFactions.ts";
import { useLocalGame } from "../../aoi/localGame.ts";

/** 表单里正在做的派系 */
export interface Draft {
    /** 现在填的内容（没规整过：0 也留着、能力按添加的先后排） */
    record: FactionRecord;
    /** 它是从服务器上哪一份改出来的；新建的、从官方复制的、从文件导入的，是 null */
    base: string | null;
    /** 它是哪一份草稿；还不算草稿（没改过）的是 null */
    key: string | null;
}

/** 存在浏览器里的一份草稿 */
export interface StoredDraft {
    key: string;
    record: FactionRecord;
    base: string | null;
    /** 最后一次改的时间（ISO） */
    updatedAt: string;
    /**
     * 谁的草稿：账户编号（M8-2）。同一个浏览器换账户登录，各看各的。
     * 没有这一项的是没登录时改的（和 M8-2 以前的），谁先在这个浏览器里登录就归谁（claimDrafts）
     */
    owner?: string;
}

/** 这个账户（没登录是 null）看得到的草稿：自己的；没登录时看没有主人的 */
export function draftsOf(drafts: readonly StoredDraft[], accountId: string | null): StoredDraft[] {
    return drafts.filter((d) => (accountId === null ? d.owner === undefined : d.owner === accountId));
}

const DRAFTS_KEY = "aoi-workshop-drafts";
const ART_KEY = "aoi-workshop-draft-art";
const CURRENT_KEY = "aoi-workshop-current";

function read<T>(key: string, fallback: T): T {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}
function write(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch { /* 存不了（浏览器不允许、空间满了）就算了，草稿只是留在这一次打开的网页里 */ }
}

/** 浏览器里存着的草稿图：文件名 → data: 地址。读出来先放回 customFactions.ts 的"刚选的图"里，预览、试玩照常能用 */
function restoreArt(): void {
    const art = read<Record<string, string>>(ART_KEY, {});
    for (const [file, data] of Object.entries(art)) {
        try {
            const [head, body] = data.split(",");
            const type = /data:([^;]+)/.exec(head)?.[1] ?? "image/webp";
            const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
            keepLocalArt(file, new Blob([bytes], { type }));
        } catch { /* 坏了的不要 */ }
    }
}

function loadDrafts(): StoredDraft[] {
    if (typeof localStorage === "undefined") return [];
    restoreArt();
    const list = read<StoredDraft[]>(DRAFTS_KEY, []);
    return Array.isArray(list) ? list.filter((d) => typeof d?.key === "string" && typeof d.record === "object" && d.record !== null) : [];
}

const initialDrafts = loadDrafts();
/** 上次在改的那一份草稿（刷新了"改一个派系"那一页，接着改它） */
const current = typeof localStorage === "undefined" ? null : read<string | null>(CURRENT_KEY, null);
const resumed = initialDrafts.find((d) => d.key === current);

export const useWorkshopDraft = create<{ draft: Draft; drafts: StoredDraft[] }>(() => ({
    draft: resumed !== undefined ? { record: resumed.record, base: resumed.base, key: resumed.key } : { record: emptyRecord(), base: null, key: null },
    drafts: initialDrafts,
}));

/** 一份记录的编号；不合法的是 null */
function idOf(record: unknown): string | null {
    return validateRecord(record).length > 0 ? null : recordId(normalizeRecord(record as FactionRecord));
}

const EMPTY = canonicalJson(emptyRecord());

/** 这个派系现在算不算草稿：新的改得和空白的不一样；从服务器上打开的改得和那一份不一样 */
function isDraft(d: Pick<Draft, "record" | "base">): boolean {
    if (d.base === null) return canonicalJson(d.record) !== EMPTY;
    return idOf(d.record) !== d.base;
}

/** 草稿里还没传上去的图，存进浏览器（读成 data: 地址是异步的）；没有草稿在用的图去掉 */
async function saveArt(drafts: StoredDraft[]): Promise<void> {
    const old = read<Record<string, string>>(ART_KEY, {});
    const next: Record<string, string> = {};
    for (const d of drafts) {
        const file = d.record.art?.board;
        if (file === undefined || file in next) continue;
        if (old[file] !== undefined) {
            next[file] = old[file];
            continue;
        }
        const blob = artToUpload(file);
        if (blob === null) continue; // 服务器上有的图不用存
        next[file] = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        }).catch(() => "");
        if (next[file] === "") delete next[file];
    }
    write(ART_KEY, next);
}

function persist(drafts: StoredDraft[], draft: Draft): void {
    write(DRAFTS_KEY, drafts);
    write(CURRENT_KEY, draft.key);
    void saveArt(drafts);
}

/** 随便起一个草稿的编号 */
const newKey = () => `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/**
 * 换掉表单里的派系，或者照现在的改（和 useState 的 set 一样的用法）。
 * 改完看一眼：算草稿就存进浏览器（还没有编号的给一个），不算了（改回原样、存到服务器上了）就从草稿里去掉
 */
export function setWorkshopDraft(next: Draft | ((d: Draft) => Draft)): void {
    useWorkshopDraft.setState((s) => {
        let draft = typeof next === "function" ? next(s.draft) : next;
        let drafts = s.drafts;
        if (isDraft(draft)) {
            const key = draft.key ?? newKey();
            draft = { ...draft, key };
            const owner = useAccount.getState().account?.id ?? drafts.find((d) => d.key === key)?.owner;
            const stored: StoredDraft = { key, record: draft.record, base: draft.base, updatedAt: new Date().toISOString(), ...(owner !== undefined ? { owner } : {}) };
            drafts = drafts.some((d) => d.key === key) ? drafts.map((d) => (d.key === key ? stored : d)) : [...drafts, stored];
        } else if (draft.key !== null) {
            const key = draft.key;
            drafts = drafts.filter((d) => d.key !== key);
            draft = { ...draft, key: null };
        }
        persist(drafts, draft);
        return { draft, drafts };
    });
}

/** 打开一份草稿接着改 */
export function openDraft(key: string): void {
    const d = useWorkshopDraft.getState().drafts.find((x) => x.key === key);
    if (d !== undefined) setWorkshopDraft({ record: d.record, base: d.base, key: d.key });
}

/** 删掉几份草稿。表单里正在改的那一份也在里面的话，表单换成空白的 */
export function deleteDrafts(keys: readonly string[]): void {
    useWorkshopDraft.setState((s) => {
        const drafts = s.drafts.filter((d) => !keys.includes(d.key));
        const draft = s.draft.key !== null && keys.includes(s.draft.key) ? { record: emptyRecord(), base: null, key: null } : s.draft;
        persist(drafts, draft);
        return { draft, drafts };
    });
}

/**
 * 从试玩回派系工坊，接着改刚才试玩的那个派系。
 * 表单里还是它（没刷新过页面）：原样回去。不是它了（刷新过，草稿没了）：照这一局存档里的快照载回来。
 * 试玩的那一局不动，之后还能从"本地试玩"回去接着打
 */
export function backToWorkshop(): void {
    const start = useLocalGame.getState().start;
    if (start?.kind === "new" && start.workshop !== undefined) {
        const played = start.options.customFactions?.[0];
        const playedId = idOf(played);
        if (playedId !== null && playedId !== idOf(useWorkshopDraft.getState().draft.record)) {
            setWorkshopDraft({ record: played as unknown as FactionRecord, base: start.workshop.base, key: null });
        }
    }
    navigate({ name: "workshop", section: "factions", edit: true });
}

// ---------- 提示 ----------

/** 派系工坊顶上的一条提示（首页和改派系那一页共用一个地方存：比如改派系那一页删掉派系以后，跳回首页还看得到"删掉了"） */
export interface WorkshopNotice {
    text: string;
    problems?: string[];
    bad?: boolean;
    /** "home"：写给派系工坊首页的（只在首页显示）；不写：写给改派系那一页的（只在那一页显示） */
    page?: "home";
}

export const useWorkshopNotice = create<{ notice: WorkshopNotice | null }>(() => ({ notice: null }));

export function setWorkshopNotice(notice: WorkshopNotice | null): void {
    useWorkshopNotice.setState({ notice });
}

/**
 * 登录了（M8-2）：这个浏览器里没有主人的草稿归这个账户；表单里正在改的草稿是别的账户的，表单换成空白的。
 * 退出登录：表单里正在改的是刚才那个账户的草稿，也换成空白的
 */
function claimDrafts(accountId: string | null): void {
    useWorkshopDraft.setState((s) => {
        const drafts = accountId === null ? s.drafts : s.drafts.map((d) => (d.owner === undefined ? { ...d, owner: accountId } : d));
        const current = s.draft.key === null ? undefined : drafts.find((d) => d.key === s.draft.key);
        const foreign = current !== undefined && (accountId === null ? current.owner !== undefined : current.owner !== accountId);
        const draft = foreign ? { record: emptyRecord(), base: null, key: null } : s.draft;
        if (drafts === s.drafts && draft === s.draft) return s;
        persist(drafts, draft);
        return { draft, drafts };
    });
}
if (typeof localStorage !== "undefined") {
    let last: string | null | undefined;
    const start = useAccount.getState();
    if (!start.checking) {
        last = start.account?.id ?? null;
        claimDrafts(last);
    }
    useAccount.subscribe((a) => {
        if (a.checking) return;   // 还在问"我是谁"：等问回来再看
        const id = a.account?.id ?? null;
        if (id === last) return;
        last = id;
        claimDrafts(id);
    });
}
