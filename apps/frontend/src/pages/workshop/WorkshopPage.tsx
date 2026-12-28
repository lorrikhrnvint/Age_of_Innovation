// 派系工坊（#/workshop，M7-2）：自己做派系。能进网站的人都能用，不另设密钥。
//
//   左边：表单（名字、派系板图、开局、能力）
//   右边：上面是预览（派系板图、头像、照数值生成的能力说明），下面是新建、从官方派系复制一个来改、
//         服务器上的派系名单、修改记录（谁、什么时候做了什么，能把以前的内容载回来）
//   按钮：保存（存到服务器）、试玩（不用保存，直接开一局本地试玩）、自检（后台打十几局随机对局，看会不会出错）、
//         导出（一个 .json 文件，图也在里面）、收录 / 取消收录、删除；右边"新的派系"里还能从文件导入
//
// 表单是照能力清单（packages/community 的 CATALOG）自动画的：清单里每一项写明自己有哪些参数、能填多大，
// 这里只管"整数、是否、一份资源、按人数填的数"这四种参数各画成什么样。以后清单加了项，这里自动多出来，不用改这个文件。
// 填得对不对由 validateRecord 说了算（服务器保存时用的是同一个函数），问题一条条列在表单上面。
//
// 派系板图：选一张图（浏览器打得开的都行），拖框裁出派系板那一块，浏览器存成 750 × 508 的 webp（存不了 webp 就存 jpg），
// 保存时才传到服务器（CropBox.tsx）。原图不上传
import "./workshop.css";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ALL_FACTION_IDS, DISCIPLINES, diyFactionIds, diyFactionsOf, factionDef, type FactionId, type FactionRules, type Json, type OfficialFactionId } from "@aoi/engine/aoi";
import {
    ABILITY_CATEGORIES, BUNDLE_KEYS, BUNDLE_LABEL, CATALOG, OPENING_LIMITS, RECORD_LIMITS, SETUP_VARIANTS, SETUP_VARIANT_LABEL, START_MAX,
    artKind, catalogItem, categoryOf, defToRecord, defaultParams, emptyRecord, isTrialAbility, normalizeRecord, recordId, sha256Bytes, validateRecord,
    type BundleLimits, type ByCountValue, type CatalogItem, type CategoryKey, type FactionRecord, type ParamSpec, type ParamValue, type RecordBundle, type SetupVariant,
} from "@aoi/community";
import { Shell } from "../../app/Shell.tsx";
import { requireLogin, useAccount } from "../../app/account.ts";
import { navigate } from "../../app/router.ts";
import {
    artToUpload, artUrl, canEditFaction, composeBoard, deleteFaction, keepLocalArt, loadCustomFactions, registerCustom, saveFaction, setAdopted, setOwner, uploadArt,
    useCustomFactions,
    type FactionEntry,
} from "../../aoi/customFactions.ts";
import { factionAbilityLines } from "../../aoi/describe.ts";
import { DISCIPLINE_NAME, factionName } from "../../aoi/labels.ts";
import { startLocalGame } from "../../aoi/localGame.ts";
import { FactionToken } from "../../aoi/pieces.tsx";
import { CropBox } from "./CropBox.tsx";
import { setWorkshopDraft, setWorkshopNotice, useWorkshopDraft, useWorkshopNotice, type Draft } from "./draft.ts";
import { exportFaction, importFaction } from "./exchange.ts";
import { clearSelfCheck, startSelfCheck, stopSelfCheck, useSelfCheck } from "./selfCheck.ts";
import { trialCodesFor, trialKeysIn, useTrial } from "./trial.ts";

/** 选的原图最大多大：原图只在浏览器里裁，不上传，所以可以比较大；太大了手机上会卡 */
const SOURCE_MAX_BYTES = 30 * 1024 * 1024;
const VERSIONS: { id: string; name: string; rules: FactionRules }[] = [
    { id: "official", name: "官方版", rules: {} },
    { id: "enhanced", name: "派系强化包版", rules: { enhanced: true } },
    { id: "diy", name: "DIY@洛瑞 版", rules: { diyBalance: true, diyTiles: true } },
    // 只开 DIY@pyc 时的写法：pyc 改过的 12 个派系用 pyc 版
    { id: "pyc", name: "DIY@pyc 版", rules: { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: false, pyc: true }) } },
];
/** 能复制的官方派系（蜻蜓人、未来人的能力和自己的专属板块绑在一起，清单里没有，复制不了） */
const COPYABLE: OfficialFactionId[] = ALL_FACTION_IDS.filter((id) => defToRecord(factionDef(id), "x") !== null);


// ---------- 表单里的小零件 ----------

/** 一份资源里每一样的短名字（表头、紧凑的一行用；完整的名字在鼠标说明里） */
const BUNDLE_SHORT: Record<(typeof BUNDLE_KEYS)[number], string> = {
    coins: "金币", tools: "工具", scholars: "学者", power: "能量", books: "书", vp: "分", unlocks: "解锁", chronos: "时间旅行",
};

/** 一个整数输入框。空着当 0；填的数超出范围不在这里拦，由上面的问题列表说出来。能填的范围写在鼠标说明里 */
function NumInput({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (n: number) => void }) {
    return (
        <input
            className="field-input ws-int" type="number" inputMode="numeric" min={min} max={max} step={1} value={value}
            title={`${label}：${min}~${max}`} aria-label={label}
            onChange={(e) => onChange(e.target.value === "" ? 0 : Math.trunc(Number(e.target.value)) || 0)}
        />
    );
}

/** 名字和输入框排在一行 */
function Num({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
    return (
        <label className="ws-num">
            <span>{label}</span>
            <NumInput label={label} value={value} min={min} max={max} onChange={onChange} />
        </label>
    );
}

/** 一份资源：上限里有的每一样一个小输入框，排成一行。0 的不写进记录 */
function Bundle({ value, max, onChange }: { value: RecordBundle; max: BundleLimits; onChange: (b: RecordBundle) => void }) {
    return (
        <div className="ws-nums">
            {BUNDLE_KEYS.filter((key) => max[key] !== undefined).map((key) => (
                <label key={key} className="ws-num" title={BUNDLE_LABEL[key]}>
                    <span>{BUNDLE_SHORT[key]}</span>
                    <NumInput label={BUNDLE_LABEL[key]} value={value[key] ?? 0} min={0} max={max[key]!} onChange={(n) => onChange(setBundle(value, key, n))} />
                </label>
            ))}
        </div>
    );
}

function setBundle(value: RecordBundle, key: (typeof BUNDLE_KEYS)[number], n: number): RecordBundle {
    const { [key]: _old, ...rest } = value;
    return n === 0 ? rest : { ...rest, [key]: n };
}

/** 一行：左边是名字，右边是要填的东西 */
function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="ws-row">
            <span className="ws-param-label">{label}</span>
            {children}
        </div>
    );
}

/** 清单里一项能力的一个参数（bundle 在表格里画的不走这里） */
function Param({ spec, value, onChange }: { spec: ParamSpec; value: ParamValue | undefined; onChange: (v: ParamValue) => void }) {
    switch (spec.kind) {
        case "int":
            return <Num label={spec.label} value={typeof value === "number" ? value : spec.default} min={spec.min} max={spec.max} onChange={onChange} />;
        case "bool":
            return (
                <label className="ws-check">
                    <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
                    <span>{spec.label}</span>
                </label>
            );
        case "bundle":
            return (
                <Row label={spec.label}>
                    <Bundle value={(typeof value === "object" && !Array.isArray(value) ? value : {}) as RecordBundle} max={spec.max} onChange={onChange} />
                </Row>
            );
        case "byCount": {
            const list = (Array.isArray(value) ? value : [spec.default, spec.default, spec.default, spec.default]) as ByCountValue;
            return (
                <Row label={`${spec.label}（按人数）`}>
                    <div className="ws-nums">
                        {[2, 3, 4, 5].map((n, i) => (
                            <Num key={n} label={`${n} 人`} value={list[i]} min={spec.min} max={spec.max} onChange={(v) => onChange(list.map((x, k) => (k === i ? v : x)) as ByCountValue)} />
                        ))}
                    </div>
                </Row>
            );
        }
        // 多选（M7-4，规划板上的工坊位）：一排小方块，点亮哪个算哪个
        case "multi": {
            const picked = Array.isArray(value) ? (value as number[]) : [];
            const all = Array.from({ length: spec.max - spec.min + 1 }, (_, i) => spec.min + i);
            return (
                <Row label={spec.label}>
                    <div className="ws-squares" role="group" aria-label={spec.label}>
                        {all.map((n) => {
                            const on = picked.includes(n);
                            return (
                                <button
                                    key={n} type="button" aria-pressed={on} className={on ? "is-on" : undefined}
                                    onClick={() => onChange(on ? picked.filter((x) => x !== n) : [...picked, n].sort((x, y) => x - y))}
                                >{n}</button>
                            );
                        })}
                    </div>
                </Row>
            );
        }
        // 从几个里选一个（M7-3）：下拉框
        case "pick":
            return (
                <Row label={spec.label}>
                    <select className="field-input ws-select" value={typeof value === "string" ? value : spec.default} onChange={(e) => onChange(e.target.value)}>
                        {spec.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </Row>
            );
    }
}

/**
 * 一项能力的参数怎么排：连着的几份资源（上限一样的）画成一张表，一份一行、每样一列
 * （"收入看桥两头"七种建筑、"中立建筑二选一"两样）；资源后面紧跟着"同名 + Levels"的整数（每种建筑任选学科几次）当表里的最后一列。
 * 别的参数：整数排在一行里，勾选框、单独一份资源、按人数的各占一行
 */
type Layout =
    | { kind: "table"; rows: { spec: Extract<ParamSpec, { kind: "bundle" }>; levels?: Extract<ParamSpec, { kind: "int" }> }[] }
    | { kind: "ints"; specs: ParamSpec[] }
    | { kind: "one"; spec: ParamSpec };

function layoutOf(params: readonly ParamSpec[]): Layout[] {
    const out: Layout[] = [];
    const used = new Set<string>();
    for (let i = 0; i < params.length; i++) {
        const spec = params[i];
        if (used.has(spec.key)) continue;
        if (spec.kind === "bundle") {
            const rows: Extract<Layout, { kind: "table" }>["rows"] = [];
            for (let j = i; j < params.length; j++) {
                const s = params[j];
                if (used.has(s.key)) continue;
                if (s.kind !== "bundle" || JSON.stringify(s.max) !== JSON.stringify(spec.max)) break;
                const levels = params.find((x) => x.key === `${s.key}Levels` && x.kind === "int") as Extract<ParamSpec, { kind: "int" }> | undefined;
                rows.push({ spec: s, ...(levels !== undefined ? { levels } : {}) });
                used.add(s.key);
                if (levels !== undefined) used.add(levels.key);
            }
            if (rows.length >= 2) out.push({ kind: "table", rows });
            else {
                out.push({ kind: "one", spec });
                if (rows[0]?.levels !== undefined) out.push({ kind: "ints", specs: [rows[0].levels] });
            }
            continue;
        }
        if (spec.kind === "int") {
            const last = out[out.length - 1];
            if (last?.kind === "ints") last.specs.push(spec);
            else out.push({ kind: "ints", specs: [spec] });
        } else {
            out.push({ kind: "one", spec });
        }
        used.add(spec.key);
    }
    return out;
}

/** 几份资源画成一张表：一份一行、每样一列（加上"任选学科几次"那一列） */
function BundleTable({ rows, params, onChange }: {
    rows: Extract<Layout, { kind: "table" }>["rows"]; params: Record<string, ParamValue | undefined>; onChange: (key: string, v: ParamValue) => void;
}) {
    const max = rows[0].spec.max;
    const keys = BUNDLE_KEYS.filter((k) => max[k] !== undefined);
    const withLevels = rows.some((r) => r.levels !== undefined);
    return (
        <div className="ws-table-wrap">
            <table className="ws-table">
                <thead>
                    <tr>
                        <th />
                        {keys.map((k) => <th key={k} title={BUNDLE_LABEL[k]}>{BUNDLE_SHORT[k]}</th>)}
                        {withLevels && <th title="任选学科前进几次（每次 1 级）">学科</th>}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(({ spec, levels }) => {
                        const value = (params[spec.key] ?? {}) as RecordBundle;
                        const name = spec.label.replace(/：得到$/, "");
                        return (
                            <tr key={spec.key}>
                                <th scope="row">{name}</th>
                                {keys.map((k) => (
                                    <td key={k}>
                                        <NumInput label={`${name}：${BUNDLE_LABEL[k]}`} value={value[k] ?? 0} min={0} max={max[k]!} onChange={(n) => onChange(spec.key, setBundle(value, k, n))} />
                                    </td>
                                ))}
                                {withLevels && (
                                    <td>
                                        {levels !== undefined && (
                                            <NumInput
                                                label={levels.label} min={levels.min} max={levels.max}
                                                value={typeof params[levels.key] === "number" ? params[levels.key] as number : levels.default}
                                                onChange={(n) => onChange(levels.key, n)}
                                            />
                                        )}
                                    </td>
                                )}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

// ---------- 自检的结果 ----------

/** 自检的进度和结果。stale：表单改过了，结果是改之前那一版的 */
function SelfCheckPanel({ stale }: { stale: boolean }) {
    const c = useSelfCheck();
    const seconds = (c.ms / 1000).toFixed(1);
    if (c.status === "running") {
        return (
            <div className="ui-notice ws-check" role="status">
                <div>
                    <b>正在自检“{c.name}”</b>：{c.total === 0 ? "准备中…" : `打完 ${c.done} / ${c.total}`}
                    <progress max={Math.max(c.total, 1)} value={c.done} />
                </div>
                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={stopSelfCheck}>停下</button>
            </div>
        );
    }
    if (c.status === "failed") {
        return (
            <div className="ui-notice ui-notice-error ws-check" role="alert">
                <div>自检自己出错了（不一定是派系的问题）：{c.message}</div>
                <button type="button" onClick={clearSelfCheck} aria-label="关闭">×</button>
            </div>
        );
    }
    const r = c.report!;
    const untested = Object.entries(r.used).filter(([, n]) => n === 0).map(([k]) => k);
    return (
        <div className={r.ok ? "ui-notice ws-check" : "ui-notice ui-notice-error ws-check"} role={r.ok ? "status" : "alert"}>
            <div>
                {stale && <p className="ws-check-stale">这是改之前那一版的结果，表单改过了，要再自检一次。</p>}
                {r.ok ? (
                    <b>“{c.name}”自检通过</b>
                ) : (
                    <b>“{c.name}”自检有 {r.errors.length} 处出错</b>
                )}
                <span>：打完 {r.games.length} 局随机对局（2~5 人 × 固定组合、轮抽、全摆轮抽），和 {r.openings} 个别的派系各打了开局，用了 {seconds} 秒。</span>
                {!r.ok && (
                    <ul>
                        {r.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}
                        {r.errors.length > 12 && <li>……还有 {r.errors.length - 12} 处</li>}
                    </ul>
                )}
                {untested.length > 0 && <p className="muted">这几样一次都没用到，没测到：{untested.join("、")}</p>}
                {!r.ok && <p className="muted">出错多半是能力的组合引擎没料到。把出错的内容（或者导出的文件）发给开发的人看看。</p>}
            </div>
            <button type="button" onClick={clearSelfCheck} aria-label="关闭">×</button>
        </div>
    );
}

// ---------- 页面 ----------

export function WorkshopPage() {
    const account = useAccount((s) => s.account);
    const { entries, loaded, error: listError, writable } = useCustomFactions();
    /** 服务器关掉了保存（部署的版本现在是这样）：只能试玩 */
    const tryOnly = loaded && listError === null && !writable;
    const TRY_ONLY_TITLE = "现在只能试玩：服务器上暂时关掉了保存、收录、删除";
    const CHECK_TITLE = "在后台打十几局随机对局，看这个派系会不会把游戏弄坏（要十几秒）";
    // 草稿放在页面外面（draft.ts）：去试玩再回来，填到一半的内容还在
    const draft = useWorkshopDraft((s) => s.draft);
    const setDraft = setWorkshopDraft;
    // 顶上的提示放在页面外面（draft.ts）：改派系那一页删掉派系以后，跳回首页还看得到"删掉了"
    /** 写给首页的提示（比如“删掉了”）不在这一页显示 */
    const notice = useWorkshopNotice((s) => (s.notice?.page === "home" ? null : s.notice));
    const setNotice = setWorkshopNotice;
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [copyFrom, setCopyFrom] = useState<OfficialFactionId>(COPYABLE[0]);
    const [copyVersion, setCopyVersion] = useState("diy");
    /** 正在裁的原图（浏览器里的临时地址）；没在裁是 null */
    const [cropSrc, setCropSrc] = useState<string | null>(null);
    /** "添加一项能力"里点开的是哪一类；都没点开是 null */
    const [addCategory, setAddCategory] = useState<CategoryKey | null>(null);
    /** "从几样里挑一样"点过"再加一样"以后摆几组（按能力在列表里的位置记；去掉能力时清空） */
    const [shownGroups, setShownGroups] = useState<Record<number, number>>({});
    const check = useSelfCheck();
    /** 点了"自检并保存"、正在自检的那一版（派系编号）：自检通过了就保存它。只自检的是 null */
    const [saveAfterCheck, setSaveAfterCheck] = useState<string | null>(null);

    /** 重新拿名单 */
    const reload = async () => {
        await loadCustomFactions();
    };
    useEffect(() => { void reload(); }, []);

    const { record } = draft;
    // 试跑的能力（M7-5，这个账户存在这个浏览器里的能力代码）：清单里多了、少了、换了新版，表单和预览都要重新算
    const trialRev = useTrial((s) => s.rev);
    const problems = useMemo(() => validateRecord(record), [record, trialRev]);   // eslint-disable-line react-hooks/exhaustive-deps
    /** 规整过的记录和它的编号；填得不对时是 null */
    const ready = useMemo(() => {
        if (problems.length > 0) return null;
        const normalized = normalizeRecord(record);
        return { record: normalized, id: recordId(normalized) };
    }, [record, problems]);
    /** 用到了哪几项试跑的能力：用了的派系存不到服务器上（服务器不认识它们） */
    const trialUsed = useMemo(() => trialKeysIn(record), [record, trialRev]);   // eslint-disable-line react-hooks/exhaustive-deps
    const TRIAL_TITLE = `用了试跑的能力（${trialUsed.join("、")}），存不到服务器上：服务器不认识它。能预览、试玩、自检，草稿留在这个浏览器里`;
    /** 预览：把现在填的登记进引擎（编号是内容算出来的，登记多少次都一样），照它的数值生成能力说明 */
    const preview = useMemo(() => {
        if (ready === null) return null;
        try {
            const id = registerCustom(ready.record);
            return { id, lines: factionAbilityLines(id, { playerCount: 4 }) };
        } catch (e) {
            console.error(e);
            return null;
        }
    }, [ready, trialRev]);   // eslint-disable-line react-hooks/exhaustive-deps

    const saved: FactionEntry | undefined = entries.find((f) => f.id === draft.base);
    /** 和服务器上那一份比，有没有改过 */
    const changed = draft.base === null || ready === null || ready.id !== draft.base;
    /** 别人的派系（M8-2）：只有作者和管理员能改、能删（服务器也守着）。没登录时服务器上的都算别人的 */
    const locked = saved !== undefined && !canEditFaction(saved, account);
    const LOCKED_TITLE = "这是别人的派系：只有作者和管理员能改、能删。点“复制一份”去改；也能试玩、自检、导出";
    /** 作者（不是管理员）改一个收录了的派系：保存以后变回未收录，等管理员再收录 */
    const willUnadopt = saved !== undefined && saved.adopted && !locked && account?.admin !== true;
    /** 转给别人（管理员）：输入框里的昵称 */
    const [ownerInput, setOwnerInput] = useState("");
    /** 名字和服务器上别的派系重了（12-10；服务器也查）。自己换下的那一份不算 */
    const sameName = entries.find((f) => f.record.name === record.name.trim() && f.id !== draft.base);
    /** 刚选的图（还没保存）用浏览器里那一份，别的从服务器拿 */
    const boardUrl = record.art === null ? null : artUrl(record.art.board);
    /** 预览的派系板：照"图 + 名字"现画的那张（和桌面、图鉴上的一样，左上角名字栏）；还没画好时先用原图 */
    const [composed, setComposed] = useState<{ key: string; url: string } | null>(null);
    const composeKey = boardUrl === null ? null : `${boardUrl}\n${record.name}`;
    useEffect(() => {
        if (boardUrl === null || composeKey === null) return;
        let live = true;
        composeBoard(boardUrl, record.name).then((url) => { if (live) setComposed({ key: composeKey, url }); }, () => undefined);
        return () => { live = false; };
    }, [boardUrl, record.name, composeKey]);
    const shownBoard = composed !== null && composed.key === composeKey ? composed.url : boardUrl;

    const edit = (patch: Partial<FactionRecord>) => {
        setDraft((d) => ({ ...d, record: { ...d.record, ...patch } }));
        setConfirmDelete(false);
    };
    /** 表单换成别的派系。key 不写：算一份新的草稿（原来那一份草稿留着，首页还看得到） */
    const open = (next: Omit<Draft, "key"> & { key?: string | null }, text?: string) => {
        setDraft({ key: null, ...next });
        setConfirmDelete(false);
        setNotice(text === undefined ? null : { text });
    };

    // ---------- 图 ----------

    /** 选了一张原图：先拖框裁 */
    const pickImage = (file: File | undefined) => {
        if (file === undefined) return;
        if (file.size > SOURCE_MAX_BYTES) return setNotice({ text: `这张图 ${Math.round(file.size / 1024 / 1024)} MB，太大了，最多 ${SOURCE_MAX_BYTES / 1024 / 1024} MB`, bad: true });
        closeCrop();
        setCropSrc(URL.createObjectURL(file));
        setNotice(null);
    };
    const closeCrop = () => {
        setCropSrc((src) => {
            if (src !== null) URL.revokeObjectURL(src);
            return null;
        });
    };
    /** 裁好了：这一张就是派系板图。先留在浏览器里（预览、试玩都用这一份），保存时才传到服务器 */
    const takeCropped = async (image: Blob) => {
        const bytes = new Uint8Array(await image.arrayBuffer());
        const ext = artKind(bytes);
        if (ext === null) return setNotice({ text: "浏览器存出来的图格式不对，换一个浏览器试试", bad: true });
        const name = `${sha256Bytes(bytes)}.${ext}`;
        keepLocalArt(name, image);
        // 头像位置：换了图，原来点的那一点多半不对了，放回正中间，再在右边的图上点一下
        setDraft((d) => ({ ...d, record: { ...d.record, art: { board: name, avatar: { x: 0.5, y: 0.5 } } } }));
        closeCrop();
        setNotice({ text: `图裁好了（${Math.round(bytes.length / 1024)} KB）。在右边预览的图上点一下人物的脸，头像就裁那一块` });
    };
    useEffect(() => () => { if (cropSrc !== null) URL.revokeObjectURL(cropSrc); }, [cropSrc]);
    /** 在图上点一下：头像把这一点放在圆心 */
    const pickAvatar = (e: React.MouseEvent<HTMLImageElement>) => {
        if (record.art === null) return;
        const box = e.currentTarget.getBoundingClientRect();
        const clamp = (n: number) => Math.round(Math.min(Math.max(n, 0), 1) * 1000) / 1000;
        edit({ art: { ...record.art, avatar: { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) } } });
    };

    // ---------- 按钮 ----------

    const copyOfficial = () => {
        const version = VERSIONS.find((v) => v.id === copyVersion)!;
        // DIY@pyc 没改的派系（鼹鼠、发明家……），"pyc 版"就是官方版：说一声，免得以为复制到了另一个版本
        if (version.id === "pyc" && !diyFactionIds("pyc").includes(copyFrom)) {
            return setNotice({ text: `DIY@pyc 没改过${factionName(copyFrom)}，它在 pyc 局里用的就是官方版。要复制请选“官方版”`, bad: true });
        }
        const copied = defToRecord(factionDef(copyFrom, version.rules), `${factionName(copyFrom)}改`.slice(0, RECORD_LIMITS.name));
        if (copied === null) return setNotice({ text: `${factionName(copyFrom)}的${version.name}有清单里写不了的能力，复制不了`, bad: true });
        open({ record: copied, base: null }, `复制了${factionName(copyFrom)}（${version.name}）。改好以后点“自检并保存”，它是一个新的派系，原版不会变`);
    };

    const save = async () => {
        if (ready === null || !writable || locked || sameName !== undefined || trialUsed.length > 0) return;
        if (account === null) return requireLogin(() => undefined, "登录以后才能把派系存到服务器上");
        setBusy(true);
        let toSave = ready.record;
        // 图是刚选的、还没传过：先传上去
        const image = toSave.art === null ? null : artToUpload(toSave.art.board);
        if (image !== null && toSave.art !== null) {
            const up = await uploadArt(image);
            if (!up.ok) {
                setBusy(false);
                return setNotice({ text: `图没传上去：${up.message}`, bad: true });
            }
            toSave = { ...toSave, art: { ...toSave.art, board: up.data.file } };
        }
        const reply = await saveFaction(toSave, draft.base ?? undefined);
        setBusy(false);
        if (!reply.ok) return setNotice({ text: `没存上：${reply.message}`, problems: reply.problems, bad: true });
        // 带着草稿的编号：存好了就不算草稿了，从草稿里去掉
        open({ record: reply.data.record, base: reply.data.id, key: draft.key }, `存好了：${reply.data.record.name}。${reply.data.adopted ? "它是收录的，开局设置的“民间”一栏里有它" : "它还没收录：开局设置里打开“民间派系”，在“未收录”一栏勾上就能用"}`);
        void reload();
    };

    /** 派系用到"解锁"（扩展的东西）：试玩、自检都要开扩展 */
    const needsExpansion = ready !== null && (JSON.stringify(ready.record).includes('"unlocks"') || JSON.stringify(ready.record).includes('"chronos"'));

    /** 不用保存，直接用现在填的开一局本地试玩：2 人、全摆轮抽，所有派系都摆出来，这个派系一定在里面 */
    const tryOut = () => {
        if (ready === null || preview === null) return;
        startLocalGame({
            kind: "new", seed: `工坊试玩-${Math.floor(Math.random() * 100000)}`,
            options: {
                playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true },
                ships: false,
                ...(needsExpansion ? { expansion: true } : {}),
                communityFactions: [preview.id], customFactions: [ready.record as unknown as Json],
            },
            // 记下这局是从派系工坊开的：试玩的桌面上多一个"回到派系工坊"按钮
            workshop: { base: draft.base },
        }, ["玩家1", "玩家2"]);
        navigate({ name: "local" });
    };

    /** 自检：后台打 12 局随机对局（2~5 人 × 三种开局）和每个别的派系各打一个开局，看会不会出错 */
    const selfCheck = () => {
        if (ready === null || preview === null) return;
        startSelfCheck(preview.id, ready.record.name, {
            record: ready.record, options: { ships: false, ...(needsExpansion ? { expansion: true } : {}) },
            // 后台线程有自己的一份清单：派系用到的试跑能力的代码一起发过去
            abilities: trialCodesFor(ready.record, account?.id ?? null),
        });
    };

    /** 能不能保存：有改动、服务器开着保存、没锁住、名字不重 */
    const canSave = ready !== null && writable && changed && !locked && sameName === undefined && trialUsed.length === 0;
    /** "自检并保存"（12-10，原来是两个按钮）：先自检；能保存的，自检通过了接着保存。存不了的只自检 */
    const checkAndSave = () => {
        if (ready === null || preview === null) return;
        if (canSave && account === null) return requireLogin(() => undefined, "登录以后才能把派系存到服务器上（点“自检并保存”之前先登录）");
        selfCheck();
        setSaveAfterCheck(canSave ? preview.id : null);
    };
    // 自检跑完：通过了、表单也没再改，就接着保存；没通过、改过了、停下了都不保存
    useEffect(() => {
        if (saveAfterCheck === null || check.status === "running") return;
        const id = saveAfterCheck;
        setSaveAfterCheck(null);
        if (check.status !== "done" || check.id !== id) return;
        if (!check.report!.ok) return setNotice({ text: "自检没通过，没有保存：照下面列的问题改好，再点“自检并保存”", bad: true });
        if (preview?.id !== id) return setNotice({ text: "自检的时候表单又改过了，没有保存：再点一次“自检并保存”", bad: true });
        void save();
    }, [check.status, check.id]);

    const exportIt = async () => {
        if (ready === null) return;
        const warning = await exportFaction(ready.record);
        setNotice(warning === null ? { text: `导出了“${ready.record.name}”：下载的 .json 文件里有记录和派系板图。右边“新的派系”里点“从文件导入”能载回来` } : { text: warning, bad: true });
    };
    const importIt = async (file: File | undefined) => {
        if (file === undefined) return;
        const result = await importFaction(file);
        if (!result.ok) return setNotice({ text: `没导入：${result.message}`, bad: true });
        // 服务器上已经有一模一样的（编号一样）：当作打开它
        const ok = validateRecord(result.record).length === 0;
        const id = ok ? recordId(normalizeRecord(result.record)) : null;
        const same = entries.find((f) => f.id === id);
        open({ record: result.record, base: same?.id ?? null }, `导入了“${result.record.name}”${same !== undefined ? "（服务器上已经有一模一样的）" : ""}。${result.note}`);
    };

    const adopt = async () => {
        if (saved === undefined) return;
        setBusy(true);
        const reply = await setAdopted(saved.id, !saved.adopted);
        setBusy(false);
        setNotice(reply.ok ? { text: reply.data.adopted ? "收录了：开局设置的“民间”一栏里默认勾着它" : "取消收录了：它回到“未收录”一栏，默认不勾" } : { text: `没成功：${reply.message}`, bad: true });
        void reload();
    };

    const remove = async () => {
        if (saved === undefined) return;
        setBusy(true);
        const reply = await deleteFaction(saved.id);
        setBusy(false);
        if (!reply.ok) return setNotice({ text: `没删掉：${reply.message}`, bad: true });
        open({ record: emptyRecord(), base: null, key: draft.key });
        setNotice({ text: `删掉了“${factionName(saved.id as FactionId)}”（连以前的各版一共 ${reply.data.records} 份）`, page: "home" });
        void reload();
        navigate({ name: "workshop" });
    };

    /** 别人的派系：复制一份（新的派系，名字后面加"改"），改好了存成自己的 */
    const copyIt = () => {
        if (saved === undefined) return;
        open({ record: { ...record, name: `${saved.record.name}改`.slice(0, RECORD_LIMITS.name) }, base: null },
            `复制了“${saved.record.name}”。改好以后点“自检并保存”，它是你的一个新派系，原来那个不会变`);
    };

    /** 管理员：把这个派系转给别的账户（写他现在的昵称；空着是去掉主人） */
    const transfer = async () => {
        if (saved === undefined) return;
        setBusy(true);
        const reply = await setOwner(saved.id, ownerInput.trim());
        setBusy(false);
        setNotice(reply.ok ? { text: reply.data.ownerName !== null ? `转好了：现在是 ${reply.data.ownerName} 的` : "去掉了主人：现在只有管理员能改、能删" } : { text: `没转成：${reply.message}`, bad: true });
        if (reply.ok) setOwnerInput("");
        void reload();
    };

    const usedItems = record.abilities.map((a) => a.item);
    /** 这一项还能不能再加：一般的项只能加一次；能选好几次的（"第一次达成时"）最多加到它的上限 */
    const addable = (item: CatalogItem) => usedItems.filter((k) => k === item.key).length < (item.repeat?.max ?? 1);
    /** 成组的参数（"从几样里挑一样"）现在摆几组：至少 shown 组；填过的组都摆；点过"再加一样"的多摆 */
    const visibleGroups = (item: CatalogItem, params: Record<string, ParamValue | undefined>, index: number): number => {
        const g = item.groups;
        if (g === undefined) return 0;
        const defaults = defaultParams(item);
        const filled = g.keys.reduce((last, keys, i) => (keys.some((k) => JSON.stringify(params[k]) !== JSON.stringify(defaults[k])) ? i + 1 : last), 0);
        return Math.min(g.keys.length, Math.max(g.shown, filled, shownGroups[index] ?? 0));
    };
    const setAbility = (index: number, key: string, value: ParamValue) =>
        edit({ abilities: record.abilities.map((a, i) => (i === index ? { ...a, params: { ...a.params, [key]: value } } : a)) });

    return (
        <Shell wide>
            {tryOnly && (
                <p className="ui-notice" role="status">
                    现在只能试玩：保存、收录、删除先关掉了。填好以后点“试玩”，开一局本地试玩看看效果。
                    这里填的内容不会存到服务器上，作为草稿留在这个浏览器里，在派系工坊首页的“草稿”一栏能找到。
                </p>
            )}
            {loaded && listError !== null && (
                <p className="ui-notice ui-notice-error" role="alert">
                    连不上游戏服务器（{listError}）：现在存不了、也看不到名单。表单、预览、试玩照常能用
                </p>
            )}

            <div className="ws-main">
                <section className="ui-panel ui-pad ws-bar">
                    <div className="ws-bar-title">
                        <h2 className="panel-heading">{saved !== undefined ? (changed ? `在改：${saved.record.name}` : saved.record.name) : tryOnly ? "新的派系" : "新的派系（还没保存）"}</h2>
                        <small className="muted">{saved !== undefined && !changed ? `${saved.adopted ? "收录" : saved.readopt ? "未收录（改过，等再收录）" : "未收录"} · ${saved.ownerName !== null ? `${saved.ownerName}的` : "没有主人"}${locked ? " · 只读" : ""}` : saved !== undefined ? "有改动还没保存；保存以后换下原来那一份" : tryOnly ? "只能试玩，不会存到服务器上；草稿留在这个浏览器里" : "还没保存：草稿留在这个浏览器里，保存以后出现在派系工坊首页"}</small>
                    </div>
                    <div className="ws-bar-buttons">
                        <button type="button" className="ui-btn" onClick={() => navigate({ name: "workshop" })}>← 派系工坊首页</button>
                        <button
                            type="button" className={canSave ? "ui-btn ui-btn-primary" : "ui-btn"} disabled={ready === null || busy || check.status === "running"} onClick={checkAndSave}
                            title={canSave ? `${CHECK_TITLE}；通过了就存到服务器上` : `${CHECK_TITLE}。${trialUsed.length > 0 ? TRIAL_TITLE : tryOnly ? TRY_ONLY_TITLE : locked ? LOCKED_TITLE : sameName !== undefined ? `服务器上已经有一个叫“${sameName.record.name}”的派系了，换一个名字才能保存` : saved !== undefined && !changed ? "已经存好了，没有改动" : "现在存不了"}：只自检，不保存`}
                        >
                            {canSave ? "自检并保存" : "自检"}
                        </button>
                        <button type="button" className="ui-btn" disabled={ready === null} title="不用保存，直接用现在填的开一局 2 人的本地试玩（会盖掉上一局本地试玩的存档）" onClick={tryOut}>试玩</button>
                        <button type="button" className="ui-btn" disabled={ready === null} title="下载一个 .json 文件，记录和派系板图都在里面" onClick={() => void exportIt()}>导出</button>
                        {saved !== undefined && locked && (
                            <button type="button" className="ui-btn" disabled={ready === null} title="存成你自己的一个新派系（名字后面加“改”），原来那个不会变" onClick={copyIt}>复制一份</button>
                        )}
                        {saved !== undefined && account?.admin === true && (
                            <button
                                type="button" className="ui-btn" disabled={busy || !writable} onClick={() => void adopt()}
                                title={tryOnly ? TRY_ONLY_TITLE : saved.adopted ? "放回“未收录”一栏" : "放进开局设置的“民间”一栏，默认勾着"}
                            >
                                {saved.adopted ? "取消收录" : "收录"}
                            </button>
                        )}
                        {saved !== undefined && (confirmDelete ? (
                            <>
                                <button type="button" className="ui-btn ws-danger" disabled={busy} onClick={() => void remove()}>确定删除</button>
                                <button type="button" className="ui-btn ui-btn-quiet" onClick={() => setConfirmDelete(false)}>不删了</button>
                            </>
                        ) : (
                            <button type="button" className="ui-btn ui-btn-quiet" disabled={busy || !writable || locked} title={tryOnly ? TRY_ONLY_TITLE : locked ? LOCKED_TITLE : undefined} onClick={() => setConfirmDelete(true)}>删除</button>
                        ))}
                    </div>
                    {locked && <p className="ws-warn">这是{saved?.ownerName !== null ? ` ${saved?.ownerName} ` : "没有主人"}的派系：只有作者和管理员能改、能删。想改的话点“复制一份”，存成你自己的；也能试玩、自检、导出。</p>}
                    {trialUsed.length > 0 && (
                        <p className="ws-warn">
                            用了试跑的能力（{trialUsed.join("、")}）：能预览、试玩、自检，草稿留在这个浏览器里；存不到服务器上，服务器不认识这项能力。
                            等它上线了（名字不变），这份草稿原样就能保存。
                        </p>
                    )}
                    {willUnadopt && changed && <p className="ws-warn">这个派系是收录了的，保存以后会变回未收录，要等管理员再收录。</p>}
                    {saved !== undefined && account?.admin === true && writable && (
                        <form className="ws-owner" onSubmit={(e) => { e.preventDefault(); void transfer(); }}>
                            <span className="muted">管理员：转给</span>
                            <input className="field-input" value={ownerInput} maxLength={12} placeholder="他现在的昵称；空着是去掉主人" onChange={(e) => setOwnerInput(e.target.value)} />
                            <button type="submit" className="ui-btn ui-btn-sm" disabled={busy}>转</button>
                        </form>
                    )}
                    {confirmDelete && <p className="ws-warn">删除会把“{saved?.record.name}”和它以前的各版都从服务器上拿掉，没有别的派系在用的图也一起拿掉。带它的老对局不受影响。删了就找不回来了。</p>}
                </section>

                {notice !== null && (
                    <div className={notice.bad === true ? "ui-notice ui-notice-error ws-notice" : "ui-notice ws-notice"} role={notice.bad === true ? "alert" : "status"}>
                        <div>
                            {notice.text}
                            {notice.problems !== undefined && <ul>{notice.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                        </div>
                        <button type="button" onClick={() => setNotice(null)} aria-label="关闭提示">×</button>
                    </div>
                )}
                {problems.length > 0 && (
                    <div className="ws-problems" role="alert">
                        <b>还有 {problems.length} 处要改，改好才能保存、试玩：</b>
                        <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
                    </div>
                )}
                {check.status !== "idle" && <SelfCheckPanel stale={preview === null || check.id !== preview.id} />}

                <div className="ws-cols">
                    <div className="ws-form">
                        <section className="ui-panel ui-pad">
                            <h3 className="ui-kicker">名字和派系板图</h3>
                            <Row label={`名字（最多 ${RECORD_LIMITS.name} 个字）`}>
                                <input className="field-input ws-name" value={record.name} maxLength={RECORD_LIMITS.name * 2} onChange={(e) => edit({ name: e.target.value })} />
                            </Row>
                            {sameName !== undefined && (
                                <p className="ws-warn">
                                    服务器上已经有一个叫“{sameName.record.name}”的派系了（{sameName.first?.author || sameName.author || "有人"}做的）：换一个名字才能保存。试玩、自检不受影响
                                </p>
                            )}
                            <div className="ws-art-row">
                                <label className="ui-btn ws-file">
                                    {record.art === null ? "选一张图" : "换一张图"}
                                    <input type="file" accept="image/*" onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = ""; }} />
                                </label>
                                {record.art !== null && cropSrc === null && <button type="button" className="ui-btn ui-btn-quiet" onClick={() => edit({ art: null })}>不要图</button>}
                                {cropSrc === null && <small className="muted">照片、截图都行，选好以后框出派系板那一块。不传也行，会用一张写着名字的占位图</small>}
                            </div>
                            {cropSrc !== null && (
                                <CropBox
                                    src={cropSrc} onDone={(image) => void takeCropped(image)} onCancel={closeCrop}
                                    onFail={() => { closeCrop(); setNotice({ text: "浏览器打不开这张图（格式不认识，或者文件坏了）。换成 jpg、png 再试", bad: true }); }}
                                />
                            )}
                            {record.art !== null && cropSrc === null && <p className="muted ws-hint">在右边预览的图上点一下人物的脸，头像就裁那一块。</p>}
                        </section>

                        <section className="ui-panel ui-pad">
                            <h3 className="ui-kicker">开局</h3>
                            <Row label="另外多拿">
                                <Bundle value={record.start} max={START_MAX} onChange={(start) => edit({ start })} />
                            </Row>
                            <Row label="学科等级">
                                <div className="ws-nums">
                                    {DISCIPLINES.map((d) => (
                                        <Num
                                            key={d} label={DISCIPLINE_NAME[d]} value={record.startScience[d] ?? 0} min={0} max={OPENING_LIMITS.science}
                                            onChange={(n) => {
                                                const { [d]: _old, ...rest } = record.startScience;
                                                edit({ startScience: n === 0 ? rest : { ...rest, [d]: n } });
                                            }}
                                        />
                                    ))}
                                </div>
                            </Row>
                            <div className="ws-nums">
                                <Num label="任选学科前进几次" value={record.scienceChoices} min={0} max={OPENING_LIMITS.scienceChoices} onChange={(scienceChoices) => edit({ scienceChoices })} />
                                <Num label="手上有几个附楼" value={record.startAnnexes} min={0} max={OPENING_LIMITS.annexes} onChange={(startAnnexes) => edit({ startAnnexes })} />
                            </div>
                            <Row label="开局变体">
                                <select className="field-input ws-select" value={record.setup ?? ""} onChange={(e) => edit({ setup: e.target.value === "" ? null : e.target.value as SetupVariant })}>
                                    <option value="">没有（照常放两座工坊）</option>
                                    {SETUP_VARIANTS.map((v) => <option key={v} value={v}>{SETUP_VARIANT_LABEL[v]}</option>)}
                                </select>
                            </Row>
                        </section>

                        <section className="ui-panel ui-pad">
                            <h3 className="ui-kicker">能力（{record.abilities.length}）</h3>
                            {/* 选了的能力按分类排（什么时候生效：收入时、组成城市、pass……），一类一个小标题 */}
                            {ABILITY_CATEGORIES.map((category) => {
                                const here = record.abilities.map((ability, index) => ({ ability, index })).filter(({ ability }) => categoryOf({ key: ability.item }) === category.key);
                                if (here.length === 0) return null;
                                return (
                                    <div key={category.key} className="ws-category">
                                        <h4 className="ws-category-title">{category.label}</h4>
                                        {here.map(({ ability, index }) => {
                                            const item = catalogItem(ability.item);
                                            // 成组的参数：没摆出来的那几组先不画
                                            const shown = item === undefined ? 0 : visibleGroups(item, ability.params, index);
                                            const hidden = new Set(item?.groups?.keys.slice(shown).flat() ?? []);
                                            const lastGroup = item?.groups?.keys[shown - 1] ?? [];
                                            return (
                                                <div key={`${ability.item}-${index}`} className="ws-ability">
                                                    <header>
                                                        <b>{item?.label ?? `清单里没有的一项：${ability.item}`}</b>
                                                        {isTrialAbility(ability.item) && <span className="ui-tag ui-tag-gold ws-trial-tag" title="这是你在“能力代码”页试跑的能力，只在这个浏览器里有">试跑</span>}
                                                        {item !== undefined && <small className="muted">出自{item.from}</small>}
                                                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => { setShownGroups({}); edit({ abilities: record.abilities.filter((_, i) => i !== index) }); }}>去掉</button>
                                                    </header>
                                                    {item !== undefined && layoutOf(item.params.filter((spec) => !hidden.has(spec.key))).map((part, k) => {
                                                        if (part.kind === "table") {
                                                            return <BundleTable key={k} rows={part.rows} params={ability.params} onChange={(key, v) => setAbility(index, key, v)} />;
                                                        }
                                                        if (part.kind === "ints") {
                                                            return (
                                                                <div key={k} className="ws-nums">
                                                                    {part.specs.map((spec) => <Param key={spec.key} spec={spec} value={ability.params[spec.key]} onChange={(v) => setAbility(index, spec.key, v)} />)}
                                                                </div>
                                                            );
                                                        }
                                                        return <Param key={k} spec={part.spec} value={ability.params[part.spec.key]} onChange={(v) => setAbility(index, part.spec.key, v)} />;
                                                    })}
                                                    {item?.groups !== undefined && (
                                                        <div className="ws-group-buttons">
                                                            {shown < item.groups.keys.length && (
                                                                <button type="button" className="ui-btn ui-btn-sm" onClick={() => setShownGroups({ ...shownGroups, [index]: shown + 1 })}>再加一样（最多 {item.groups.keys.length} 样）</button>
                                                            )}
                                                            {shown > item.groups.shown && (
                                                                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => {
                                                                    // 去掉最后一样：这一组的参数恢复成默认，少摆一组
                                                                    const defaults = defaultParams(item);
                                                                    setShownGroups({ ...shownGroups, [index]: shown - 1 });
                                                                    edit({ abilities: record.abilities.map((a, i) => (i === index ? { ...a, params: { ...a.params, ...Object.fromEntries(lastGroup.map((k) => [k, defaults[k]])) } } : a)) });
                                                                }}>去掉最后一样</button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                );
                            })}
                            {/* 添加：先点一类，下面列出这一类里还没选的几项，点一项加上 */}
                            <div className="ws-add">
                                <span className="ws-add-title">添加一项能力：先选什么时候生效</span>
                                <div className="ws-add-categories">
                                    {ABILITY_CATEGORIES.map((category) => {
                                        const left = CATALOG.filter((item) => categoryOf(item) === category.key && addable(item)).length;
                                        return (
                                            <button
                                                key={category.key} type="button" disabled={left === 0}
                                                className={`ui-btn ui-btn-sm ws-add-category${addCategory === category.key ? " is-on" : ""}`}
                                                onClick={() => setAddCategory(addCategory === category.key ? null : category.key)}
                                            >
                                                {category.label}<small>{left}</small>
                                            </button>
                                        );
                                    })}
                                </div>
                                {addCategory !== null && (
                                    <ul className="ws-add-items">
                                        {CATALOG.filter((item) => categoryOf(item) === addCategory && addable(item)).map((item) => (
                                            <li key={item.key}>
                                                <button type="button" onClick={() => edit({ abilities: [...record.abilities, { item: item.key, params: defaultParams(item) }] })}>
                                                    <b>{item.label}{isTrialAbility(item.key) && <span className="ui-tag ui-tag-gold ws-trial-tag ws-trial-tag-after">试跑</span>}</b>
                                                    <small className="muted">
                                                        出自{item.from}
                                                        {item.repeat !== undefined && `；已经加了 ${usedItems.filter((k) => k === item.key).length} 条，最多 ${item.repeat.max} 条`}
                                                    </small>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </section>
                    </div>

                    {/* 右边一栏：上面预览，下面新建 / 复制、服务器上的名单、修改记录 */}
                    <div className="ws-right">
                        <aside className="ws-preview">
                            <section className="ui-panel ui-pad">
                                <h3 className="ui-kicker">预览</h3>
                                {preview === null ? <p className="muted">把上面列的问题改好，这里就能看到派系板和能力说明</p> : (
                                    <>
                                        <div className="ws-preview-head">
                                            <FactionToken faction={preview.id} name={record.name} color="#F5C451" size={56} />
                                            <div>
                                                <b>{record.name}</b>
                                                <small className="muted">编号 {preview.id}</small>
                                            </div>
                                        </div>
                                        {boardUrl !== null ? (
                                            <>
                                                <div className="ws-board">
                                                    <img src={shownBoard ?? boardUrl} alt={`${record.name}的派系板`} onClick={pickAvatar} title="点一下人物的脸，头像就裁那一块" />
                                                    <i style={{ left: `${record.art!.avatar.x * 100}%`, top: `${record.art!.avatar.y * 100}%` }} aria-hidden />
                                                </div>
                                                <p className="muted ws-hint">
                                                    桌面、图鉴上就是这个样子：左上角一条名字栏写派系的名字（改名字跟着变）；名字栏右边空着，玩家板上露出印着的初始资源。
                                                    长宽比和派系板（约 3 : 2）不一样的图，多出来的两边或上下从中间裁掉。传上去的原图不改。
                                                </p>
                                            </>
                                        ) : <p className="muted ws-hint">没有派系板图，桌面上会用一张写着名字的占位图。</p>}
                                        <h4>能力说明（照数值自动生成，按 4 人局写）</h4>
                                        {preview.lines.length === 0 ? <p className="muted">没有特别的能力：开局和官方的白板一样</p> : (
                                            <ul className="ws-lines">{preview.lines.map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}</ul>
                                        )}
                                    </>
                                )}
                            </section>
                        </aside>
                        <aside className="ws-side">
                            <section className="ui-panel ui-pad">
                                <h2 className="panel-heading">新的派系</h2>
                                <button type="button" className="ui-btn ws-wide" onClick={() => open({ record: emptyRecord(), base: null })}>从空白开始</button>
                                <div className="ws-copy">
                                    <span className="ws-param-label">从官方派系复制一个来改</span>
                                    <select className="field-input" aria-label="复制哪个派系" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value as OfficialFactionId)}>
                                        {COPYABLE.map((id) => <option key={id} value={id}>{factionName(id)}</option>)}
                                    </select>
                                    <select className="field-input" aria-label="哪个版本" value={copyVersion} onChange={(e) => setCopyVersion(e.target.value)}>
                                        {VERSIONS.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                                    </select>
                                    <button type="button" className="ui-btn" onClick={copyOfficial}>复制过来</button>
                                </div>
                                <label className="ui-btn ws-wide ws-file" title="载入一个导出的 .json 文件（记录和派系板图）">
                                    从文件导入
                                    <input type="file" accept=".json,application/json" onChange={(e) => { void importIt(e.target.files?.[0]); e.target.value = ""; }} />
                                </label>
                            </section>

                        </aside>
                    </div>
                </div>
            </div>
        </Shell>
    );
}
