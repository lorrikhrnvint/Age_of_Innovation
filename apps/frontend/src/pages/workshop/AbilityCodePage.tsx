// “能力代码”页（#/workshop/code，M7-5 第 4 步）：自己写一项能力，在自己的浏览器里试。
//   我的试跑：贴代码或者选一个 .js 文件 → 名字当场查 → “检查”（后台线程：加载、格式、三条规矩、拼几个派系打几局）
//             → 通过了存进试跑清单（存在这个浏览器里，按账户分开，trial.ts），派系工坊的表单里就多这一项，带“试跑”标记
//   我的投稿：试跑清单里的每一项可以“投稿”：把代码和一段说明发给管理员（proposals.ts；服务器只存文字，不运行）。
//             这一栏看投过的、管理员的留言，能撤回还没处理完的。管理员那一头是“提案箱”（pages/admin/ProposalsPage.tsx）
//   模板和范例：给新手照着改的 8 个模板（packages/community/templates/，guideData.ts），点“用这个模板”放进编辑框；
//             下面是网站自己用的那几个能力文件（packages/community/src/abilities/），能看、能下载、能“复制一份来改”
//   写法说明：AbilityGuide.tsx（上手、查表、报错对照、让 AI 帮你写、完整参考）
// 检查报的每条问题下面带一句“怎么改”（民间包的 problemHelp）；没通过时能把报错和代码一起复制下来贴给 AI。
// 试跑的代码只在上传的人自己的浏览器里运行（派系工坊、本地试玩、两个后台线程）；不投稿就不发给服务器，也从不发给别人。
import "./workshop.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
    ABILITY_CATEGORIES, ABILITY_FILES, ABILITY_SOURCE_MAX, abilityKeyOf, abilityNameProblems, catalogItem, isTrialAbility, problemHelp, sourceProblems,
    type AbilityCheckRun,
} from "@aoi/community";
import { Shell } from "../../app/Shell.tsx";
import { ApiError, useAccount } from "../../app/account.ts";
import { navigate } from "../../app/router.ts";
import { shortTime } from "../games/data.ts";
import { AbilityGuide, type GuidePart } from "./AbilityGuide.tsx";
import { copyText } from "./copy.ts";
import { TEMPLATES, buildAiFix, type Template } from "./guideData.ts";
import { AbilityTextsBlock, textsCount } from "./AbilityTextsBlock.tsx";
import { PrLink } from "./PrLink.tsx";
import { clearAbilityCheck, startAbilityCheck, stopAbilityCheck, useAbilityCheck } from "./abilityCheck.ts";
import {
    NOTE_MAX, STATUS_LABEL, downloadText, isOpen, myProposals, proposalDetail, submitProposal, withdrawProposal, type ProposalView,
} from "./proposals.ts";
import { removeTrial, saveTrial, trialOf, useTrial, type TrialAbility } from "./trial.ts";

/** 范例文件的文字：打包时把那个目录里的 .js 原样当文字收进来（这些文件同时也是网站自己在用的代码） */
const RAW = import.meta.glob("../../../../../packages/community/src/abilities/*.js", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const EXAMPLES = ABILITY_FILES.flatMap((file) => {
    const raw = Object.entries(RAW).find(([path]) => path.endsWith(`/${file.key}.js`))?.[1];
    // 第一行的 // @ts-check 是给仓库里的类型检查看的（12-18）：页面上不显示，复制、下载也不带。
    // 带着它投稿，合进仓库以后就要照严格模式查，没写类型注释的过不了
    const code = raw?.replace(/^\/\/ @ts-check\r?\n/, "");
    return code === undefined ? [] : [{ key: file.key, label: file.label, from: file.from, category: file.category, code }];
});

const categoryLabel = (key: string) => ABILITY_CATEGORIES.find((c) => c.key === key)?.label ?? key;
const kb = (text: string) => `${(new TextEncoder().encode(text).length / 1024).toFixed(1)} KB`;

type Tab = "mine" | "sent" | "examples" | "guide";
const TABS: [Tab, string][] = [["mine", "我的试跑"], ["sent", "我的投稿"], ["examples", "模板和范例"], ["guide", "写法说明"]];

/** 哪几条报错下面写“怎么改”：同一句只写在第一次出现的那一条下面（好几局错在同一个地方时不重复一大片） */
function firstHelps(problems: string[]): Map<string, string> {
    const out = new Map<string, string>();
    const seen = new Set<string>();
    for (const text of problems) {
        const help = problemHelp(text);
        if (help === null || seen.has(help)) continue;
        seen.add(help);
        out.set(text, help);
    }
    return out;
}

/** 一条报错，下面带一句“怎么改”（认不出来的、前面已经写过同一句的，只有报错） */
function Problem({ text, helps }: { text: string; helps: Map<string, string> }) {
    const help = helps.get(text);
    return <li>{text}{help !== undefined && <small className="ac-help">怎么改：{help}</small>}</li>;
}
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/** 投稿的状态：一个小标签 */
function StatusTag({ proposal }: { proposal: ProposalView }) {
    return <span className={`ui-tag ac-status ac-status-${proposal.status}`}>{STATUS_LABEL[proposal.status]}</span>;
}

/** “我的投稿”那一栏：投过的每一份，状态、管理员的留言；看代码、下载、撤回 */
function SentList({ sent, error, onChanged, onNotice }: {
    sent: ProposalView[] | null; error: string | null; onChanged: () => void; onNotice: (notice: { text: string; bad?: boolean }) => void;
}) {
    /** 展开看代码的那一份 */
    const [shown, setShown] = useState<{ id: string; code: string } | null>(null);
    /** 点了“撤回”、等确认的那一份 */
    const [withdrawing, setWithdrawing] = useState<string | null>(null);
    const codeOf = async (id: string) => (shown?.id === id ? shown.code : (await proposalDetail(id)).code);
    const show = async (id: string) => {
        if (shown?.id === id) return setShown(null);
        try {
            setShown({ id, code: await codeOf(id) });
        } catch (e) {
            onNotice({ text: `代码没读出来：${errorText(e)}`, bad: true });
        }
    };
    const save = async (p: ProposalView) => {
        try {
            downloadText(`${p.key}.js`, await codeOf(p.id));
        } catch (e) {
            onNotice({ text: `代码没读出来：${errorText(e)}`, bad: true });
        }
    };
    const withdraw = async (p: ProposalView) => {
        setWithdrawing(null);
        try {
            await withdrawProposal(p.id);
            onNotice({ text: `撤回了“${p.key}”的投稿。试跑清单里的那一份还在` });
        } catch (e) {
            onNotice({ text: `没撤回：${errorText(e)}`, bad: true });
        }
        onChanged();
    };
    return (
        <section className="ui-panel ui-pad">
            <h3 className="ui-kicker">我的投稿{sent !== null ? `（${sent.length}）` : ""}</h3>
            {error !== null && <p className="ui-notice ui-notice-error" role="alert">读不到投稿：{error}</p>}
            {sent === null && error === null && <p className="muted ac-empty">正在读…</p>}
            {sent !== null && sent.length === 0 && (
                <p className="muted ac-empty">还没投过。在“我的试跑”的试跑清单里，点一项后面的“投稿”，把代码和一段说明发给管理员。管理员看过、放进网站以后，所有人的清单里才有这一项。</p>
            )}
            {sent !== null && sent.length > 0 && (
                <ul className="ac-list">
                    {sent.map((p) => (
                        <li key={p.id} className={shown?.id === p.id ? "ac-open" : undefined}>
                            <div className="ac-item-text">
                                <b><code>{p.key}</code> <StatusTag proposal={p} /></b>
                                {p.note !== "" && <small>{p.note}</small>}
                                {p.reply !== "" && <small className="ac-reply">管理员留言：{p.reply}</small>}
                                <small className="muted">
                                    {shortTime(p.createdAt)} 投的{p.updatedAt !== p.createdAt ? `，${shortTime(p.updatedAt)} 有变动` : ""} · {(p.bytes / 1024).toFixed(1)} KB
                                    {p.pr !== null && <> · <PrLink pr={p.pr} /></>}
                                </small>
                            </div>
                            {withdrawing === p.id ? (
                                <>
                                    <button type="button" className="ui-btn ui-btn-sm ws-danger" onClick={() => void withdraw(p)}>确定撤回</button>
                                    <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setWithdrawing(null)}>不撤了</button>
                                </>
                            ) : (
                                <>
                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => void show(p.id)}>{shown?.id === p.id ? "收起" : "看代码"}</button>
                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => void save(p)}>下载</button>
                                    {isOpen(p.status) && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" title="从服务器上拿掉这份投稿" onClick={() => setWithdrawing(p.id)}>撤回</button>}
                                </>
                            )}
                            {shown?.id === p.id && <pre className="ac-code">{shown.code}</pre>}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

/** 一个拿来试的派系打下来的那一行 */
function RunRow({ run, helps }: { run: AbilityCheckRun; helps: Map<string, string> }) {
    const params = JSON.stringify(run.params);
    return (
        <li>
            <b>{run.ok ? "通过" : "出错"}</b>　{run.how}{params === "{}" ? "" : <code className="ac-params">{params}</code>}
            {run.games > 0 && <span className="muted">　打完 {run.games} 局{run.openings > 0 ? `，和 ${run.openings} 个别的派系各打了开局` : ""}</span>}
            {run.errors.length > 0 && (
                <ul>
                    {run.errors.slice(0, 6).map((e) => <Problem key={e} text={e} helps={helps} />)}
                    {run.errors.length > 6 && <li>……还有 {run.errors.length - 6} 处</li>}
                </ul>
            )}
        </li>
    );
}

/** 检查的进度和结果。stale：框里的代码在查完以后又改过了 */
function CheckPanel({ stale }: { stale: boolean }) {
    const c = useAbilityCheck();
    const [copied, setCopied] = useState<"" | "ok" | "bad">("");
    // 换了一次检查，“复制好了”的字清掉
    useEffect(() => setCopied(""), [c.report]);
    if (c.status === "idle") return null;
    if (c.status === "running") {
        return (
            <div className="ui-notice ws-check" role="status">
                <div>
                    <p><b>正在检查</b>：{c.runs === 0 ? "加载、看格式…" : `拼了 ${c.runs} 个派系来试，第 ${c.run} 个打完 ${c.done} / ${c.total}`}</p>
                    <progress max={Math.max(c.runs * Math.max(c.total, 1), 1)} value={c.runs === 0 ? 0 : (c.run - 1) * c.total + c.done} />
                </div>
                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={stopAbilityCheck}>停下</button>
            </div>
        );
    }
    if (c.status === "failed") {
        return (
            <div className="ui-notice ui-notice-error ws-check" role="alert">
                <div>检查自己出错了（不一定是这个文件的问题）：{c.message}</div>
                <button type="button" onClick={clearAbilityCheck} aria-label="关闭">×</button>
            </div>
        );
    }
    const r = c.report!;
    /** 没通过时，把报错和查的那一版代码一起复制下来，贴给 AI 让它改 */
    const failures = [...r.problems, ...r.runs.flatMap((run) => run.errors.slice(0, 3).map((e) => `${run.how}：${e}`))];
    const helps = firstHelps([...r.problems, ...r.runs.flatMap((run) => run.errors.slice(0, 6))]);
    const copyForAi = async () => setCopied((await copyText(buildAiFix(c.code, failures, [...new Set(helps.values())]))) ? "ok" : "bad");
    const used = new Map<string, number>();
    for (const run of r.runs) for (const [name, n] of Object.entries(run.used)) used.set(name, (used.get(name) ?? 0) + n);
    const untested = [...used].filter(([, n]) => n === 0).map(([name]) => name);
    return (
        <div className={r.ok ? "ui-notice ws-check" : "ui-notice ui-notice-error ws-check"} role={r.ok ? "status" : "alert"}>
            <div>
                {stale && <p className="ws-check-stale">这是改之前那一版的结果，代码改过了，要再检查一次。</p>}
                <p>
                    <b>{r.ok ? `“${r.ability!.key}”通过了检查` : r.problems.length > 0 ? `没通过：有 ${r.problems.length} 处要改` : `“${r.ability!.key}”打起来出错了`}</b>
                    {r.runs.length > 0 && `：拼了 ${r.runs.length} 个只带这一项能力的派系，各打了几局随机对局，用了 ${(c.ms / 1000).toFixed(1)} 秒。`}
                </p>
                {!r.ok && (
                    <p className="ac-fix">
                        <button type="button" className="ui-btn ui-btn-sm" title="把下面的报错和这一版代码一起复制下来。贴给帮你写代码的 AI，让它改" onClick={() => void copyForAi()}>复制报错，贴给 AI</button>
                        <small>
                            {copied === "ok" ? "复制好了：回到和 AI 的对话里粘贴" : copied === "bad" ? "没复制成（浏览器不让）：手动选中下面的报错复制" : "自己改：照每条下面的“怎么改”；看不懂的在“写法说明 → 报错对照”里找"}
                        </small>
                    </p>
                )}
                {r.problems.length > 0 && <ul>{r.problems.map((p) => <Problem key={p} text={p} helps={helps} />)}</ul>}
                {r.runs.length > 0 && <ul className="ac-runs">{r.runs.map((run, i) => <RunRow key={i} run={run} helps={helps} />)}</ul>}
                {r.runs.length > 0 && (
                    <details className="ac-texts-details">
                        <summary>这几局里出现过的文案（{textsCount(r.texts)} 句）：按钮、决定、日志上的字，看看措辞、长短合不合适</summary>
                        <AbilityTextsBlock texts={r.texts} />
                    </details>
                )}
                {used.size > 0 && (
                    <p className="muted">
                        这几局里用了几次：{[...used].map(([name, n]) => `${name} ${n} 次`).join("、")}。
                        {untested.length > 0 && "一次都没用到的没测到（电脑是随机走的），自己试玩时多点几下。"}
                    </p>
                )}
            </div>
            <button type="button" onClick={clearAbilityCheck} aria-label="关闭">×</button>
        </div>
    );
}

export function AbilityCodePage() {
    const accountId = useAccount((s) => s.account?.id ?? null);
    const stored = useTrial((s) => s.stored);
    const rev = useTrial((s) => s.rev);
    const failed = useTrial((s) => s.failed);
    const mine = useMemo(() => trialOf(stored, accountId), [stored, accountId]);
    const check = useAbilityCheck();
    const [tab, setTab] = useState<Tab>("mine");
    const [code, setCode] = useState("");
    /** 上传的文件名；贴进来的、上传以后又改过的没有 */
    const [fileName, setFileName] = useState<string | undefined>(undefined);
    const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
    /** 模板、范例里展开看代码的那一个（模板的前面加 "t:"） */
    const [shown, setShown] = useState<string | null>(null);
    /** 写法说明现在看哪一栏 */
    const [part, setPart] = useState<GuidePart>("start");
    /** 试跑清单里点了“删掉”、等确认的那一个 */
    const [removing, setRemoving] = useState<string | null>(null);
    /** 试跑清单里展开看文案的那一个 */
    const [reading, setReading] = useState<string | null>(null);
    const editor = useRef<HTMLTextAreaElement>(null);
    /** 我投过的（服务器上的，新的在前）；还没读到是 null */
    const [sent, setSent] = useState<ProposalView[] | null>(null);
    const [sentError, setSentError] = useState<string | null>(null);
    /** 试跑清单里点了“投稿”、正在写说明的那一项 */
    const [posting, setPosting] = useState<string | null>(null);
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);

    const loadSent = async () => {
        try {
            setSent(await myProposals());
            setSentError(null);
        } catch (e) {
            setSentError(errorText(e));
        }
    };
    useEffect(() => { void loadSent(); }, [accountId]);
    /** 这个名字最近投的那一份 */
    const latest = (name: string) => sent?.find((p) => p.key === name);

    const startPosting = (item: TrialAbility) => {
        const before = latest(item.key);
        setNote(before !== undefined && isOpen(before.status) ? before.note : "");
        setPosting(item.key);
        setRemoving(null);
    };
    const post = async (item: TrialAbility) => {
        setBusy(true);
        try {
            const { replaced } = await submitProposal(item.code, note.trim(), item.texts);
            setNotice({ text: `“${item.key}”${replaced ? "换成这一版投出去了" : "投出去了"}。管理员看过会改状态、留言，在“我的投稿”里看` });
            setPosting(null);
        } catch (e) {
            setNotice({ text: `没投出去：${errorText(e)}`, bad: true });
        }
        setBusy(false);
        void loadSent();
    };

    const empty = code.trim() === "";
    // 名字当场查（不运行代码）：一选文件、一贴代码就查
    const key = useMemo(() => (empty ? null : abilityKeyOf(code)), [code, empty]);
    const nameProblems = useMemo(
        () => (empty ? [] : abilityNameProblems(key, (k) => catalogItem(k) !== undefined && !isTrialAbility(k), fileName)),
        // rev：试跑清单变了（同名的那一项是不是自己的）要重新算
        [empty, key, fileName, rev],   // eslint-disable-line react-hooks/exhaustive-deps
    );
    // 三条规矩里的字样、文件大小也是只看文字就能查的
    const textProblems = useMemo(() => (empty ? [] : sourceProblems(code)), [code, empty]);
    const current = key === null ? undefined : mine.find((item) => item.key === key);
    const running = check.status === "running";
    const blocked = empty || nameProblems.length > 0 || textProblems.length > 0;

    const setEditor = (text: string, name?: string) => {
        setCode(text);
        setFileName(name);
        clearAbilityCheck();
    };

    const pickFile = async (file: File | undefined) => {
        if (file === undefined) return;
        if (file.size > ABILITY_SOURCE_MAX) return setNotice({ text: `这个文件有 ${(file.size / 1024).toFixed(0)} KB，最多 ${ABILITY_SOURCE_MAX / 1024} KB`, bad: true });
        setNotice(null);
        setEditor(await file.text(), file.name);
    };

    const run = () => {
        if (accountId === null || blocked) return;
        setNotice(null);
        const checked = code;
        const replacing = current !== undefined;
        startAbilityCheck({ code: checked, fileName }, (report) => {
            if (!report.ok || report.ability === null) return;
            const { key: name, category } = report.ability;
            void saveTrial(checked, accountId, report.texts).then((problem) => setNotice(problem === null
                ? { text: `“${name}”${replacing ? "换成了这一版" : "放进了试跑清单"}：派系工坊的表单里，“${categoryLabel(category)}”那一类有这一项，带“试跑”标记` }
                : { text: `通过了检查，但是没存进试跑清单：${problem}`, bad: true }));
        });
    };

    /** 范例“复制一份来改”：放进编辑框，名字前面加 my（名字不能和清单里已有的一样） */
    const copyExample = (example: (typeof EXAMPLES)[number]) => {
        const base = `my${example.key[0].toUpperCase()}${example.key.slice(1)}`;
        let name = base;
        // 清单里有的（试跑的也在里面）、试跑清单里存着的名字都避开
        for (let n = 2; catalogItem(name) !== undefined || mine.some((item) => item.key === name); n++) name = `${base}${n}`;
        setEditor(example.code.replace(`key: "${example.key}"`, `key: "${name}"`));
        setTab("mine");
        setNotice({ text: `复制了范例“${example.key}”，名字改成了“${name}”（不能和清单里已有的一样）。改好以后点“检查”` });
        requestAnimationFrame(() => editor.current?.focus());
    };

    /**
     * “用这个模板”：放进编辑框。名字前面加 my；模板里用这个名字开头的行动、决定、记数据的名字一起换，
     * 这样同一个模板做两项能力、放进同一个派系也不会撞名字
     */
    const pickTemplate = (template: Template) => {
        const base = `my${template.key[0].toUpperCase()}${template.key.slice(1)}`;
        let name = base;
        for (let n = 2; catalogItem(name) !== undefined || mine.some((item) => item.key === name); n++) name = `${base}${n}`;
        setEditor(template.code.replace(new RegExp(`\\b${template.key}`, "g"), name));
        setTab("mine");
        setNotice({ text: `用了模板“${template.title}”，名字是“${name}”。可以先不改，直接点“检查”看它跑起来；怎么改成你自己的，写在代码开头的注释里` });
        requestAnimationFrame(() => editor.current?.focus());
    };

    const remove = (name: string) => {
        if (accountId === null) return;
        removeTrial(name, accountId);
        setRemoving(null);
        setNotice({ text: `从试跑清单里删掉了“${name}”。用了它的派系草稿里，这一项会显示成“清单里没有的一项”` });
    };

    return (
        <Shell wide>
            <div className="ws-main">
                <section className="ui-panel ui-pad ws-bar">
                    <div className="ws-bar-title">
                        <h2 className="panel-heading">能力代码</h2>
                        <small className="muted">自己写一项能力，先在自己的浏览器里试。试跑清单里现在有 {mine.length} 项</small>
                    </div>
                    <div className="ws-bar-buttons">
                        <div className="ui-seg ac-tabs" role="tablist" aria-label="能力代码的四栏">
                            {TABS.map(([id, label]) => (
                                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>
                            ))}
                        </div>
                        <button type="button" className="ui-btn" onClick={() => navigate({ name: "workshop", section: "factions" })}>← 派系工坊</button>
                    </div>
                </section>

                {notice !== null && (
                    <div className={notice.bad === true ? "ui-notice ui-notice-error ws-notice" : "ui-notice ws-notice"} role={notice.bad === true ? "alert" : "status"}>
                        <div>{notice.text}</div>
                        <button type="button" onClick={() => setNotice(null)} aria-label="关闭提示">×</button>
                    </div>
                )}

                {tab === "mine" && (
                    <>
                        <p className="ws-problems ac-warning" role="note">
                            这里的代码在你的浏览器里运行，能以你的身份操作这个网站（改你的派系、用你的账户发请求）。
                            只放自己写的、看得懂的，或者你自己让 AI 照“写法说明”里的提示词写的。别人发来的代码，先看懂再贴。
                        </p>
                        <section className="ui-panel ui-pad ac-editor">
                            <div className="ac-editor-head">
                                <h3 className="ui-kicker">一份能力文件</h3>
                                <label className="ui-btn ui-btn-sm ws-file">
                                    选一个 .js 文件
                                    <input type="file" accept=".js,.mjs,text/javascript,application/javascript" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
                                </label>
                                {!empty && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setEditor("")}>清空</button>}
                                <small className="muted">
                                    也可以直接把代码贴进下面的框里。第一次来：
                                    <button type="button" className="ac-link" onClick={() => { setPart("start"); setTab("guide"); }}>看上手教程</button>
                                    <button type="button" className="ac-link" onClick={() => setTab("examples")}>挑一个模板来改</button>
                                    <button type="button" className="ac-link" onClick={() => { setPart("ai"); setTab("guide"); }}>让 AI 帮你写</button>
                                </small>
                            </div>
                            <textarea
                                ref={editor} className="field-input ac-text" spellCheck={false} value={code} aria-label="能力文件的代码"
                                placeholder={"// 把能力文件的代码贴在这里\nexport default function ability(kit) {\n    return { key: \"myAbility\", … };\n}"}
                                // 上传以后又改过：按贴进来的代码算，不再查文件名
                                onChange={(e) => { setCode(e.target.value); setFileName(undefined); }}
                            />
                            {!empty && (
                                <div className="ac-name" role="status">
                                    <span>
                                        名字：<code>{key ?? "没找到"}</code>
                                        {fileName !== undefined && <>　文件：<code>{fileName}</code></>}
                                        　大小：{kb(code)}
                                    </span>
                                    {nameProblems.length === 0 && textProblems.length === 0 && (
                                        <span className="muted">
                                            {current === undefined ? "名字可以用" : current.code === code ? "和试跑清单里现在的那一版一样" : "试跑清单里已经有这个名字：通过检查以后换成这一版"}
                                        </span>
                                    )}
                                </div>
                            )}
                            {(nameProblems.length > 0 || textProblems.length > 0) && (
                                <div className="ws-problems" role="alert">
                                    <b>先改这 {nameProblems.length + textProblems.length} 处，才能检查：</b>
                                    <ul>{[...nameProblems, ...textProblems].map((p) => <Problem key={p} text={p} helps={firstHelps([...nameProblems, ...textProblems])} />)}</ul>
                                </div>
                            )}
                            <div className="ac-editor-buttons">
                                <button
                                    type="button" className="ui-btn ui-btn-primary" disabled={blocked || running} onClick={run}
                                    title="加载这份代码，看格式、名字、三条规矩；再照参数表拼几个派系各打几局随机对局。要十几秒到半分钟。通过了就放进试跑清单"
                                >
                                    {current !== undefined ? "检查，通过了就换新版" : "检查，通过了就放进试跑清单"}
                                </button>
                                {!empty && key !== null && <button type="button" className="ui-btn" onClick={() => downloadText(`${key}.js`, code)}>下载这份代码</button>}
                            </div>
                            <CheckPanel stale={check.code !== code} />
                        </section>

                        <section className="ui-panel ui-pad">
                            <h3 className="ui-kicker">试跑清单（{mine.length}）</h3>
                            {mine.length === 0 ? (
                                <p className="muted ac-empty">还没有试跑的能力。通过检查的会列在这里，存在这个浏览器里：换一个浏览器、换一台电脑就没有了，要留着请下载。</p>
                            ) : (
                                <ul className="ac-list">
                                    {mine.map((item) => (
                                        <li key={item.key}>
                                            <div className="ac-item-text">
                                                <b>{item.label}</b>
                                                <small className="muted">
                                                    <code>{item.key}</code> · {categoryLabel(item.category)} · 出自{item.from} · {shortTime(item.savedAt)} 存的 · {kb(item.code)}
                                                </small>
                                                {failed[item.key] !== undefined && (catalogItem(item.key) !== undefined && !isTrialAbility(item.key)
                                                    // 清单里已经有同名的、不是试跑的一项：它上线了
                                                    ? <small className="ac-reply">这个名字的能力已经上线了：表单里用的是网站上的那一份，这里存的这一份可以删掉</small>
                                                    : <small className="ac-bad">这一次没登记上，表单里没有它：{failed[item.key]}</small>)}
                                                {latest(item.key) !== undefined && (
                                                    <small>
                                                        投过稿：<StatusTag proposal={latest(item.key)!} />
                                                        {latest(item.key)!.reply !== "" && <span className="ac-reply">　管理员留言：{latest(item.key)!.reply}</span>}
                                                    </small>
                                                )}
                                            </div>
                                            {posting === item.key ? null : removing === item.key ? (
                                                <>
                                                    <button type="button" className="ui-btn ui-btn-sm ws-danger" onClick={() => remove(item.key)}>确定删掉</button>
                                                    <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setRemoving(null)}>不删了</button>
                                                </>
                                            ) : (
                                                <>
                                                    <button type="button" className="ui-btn ui-btn-sm" title="把这份代码放回上面的框里，改了再检查就是换新版" onClick={() => { setEditor(item.code); setNotice(null); editor.current?.focus(); }}>放进框里改</button>
                                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => downloadText(`${item.key}.js`, item.code)}>下载</button>
                                                    {item.texts !== undefined && (
                                                        <button type="button" className="ui-btn ui-btn-sm" title="检查的那几局里出现过的按钮、决定、日志上的字" onClick={() => setReading(reading === item.key ? null : item.key)}>
                                                            {reading === item.key ? "收起文案" : `看文案（${textsCount(item.texts)} 句）`}
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button" className="ui-btn ui-btn-sm" onClick={() => startPosting(item)}
                                                        title="把这份代码和一段说明发给管理员。管理员看过、放进网站以后，所有人的清单里才有这一项"
                                                    >
                                                        {latest(item.key) !== undefined && isOpen(latest(item.key)!.status) ? "再投一版" : "投稿"}
                                                    </button>
                                                    <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setRemoving(item.key)}>删掉</button>
                                                </>
                                            )}
                                            {reading === item.key && posting !== item.key && item.texts !== undefined && (
                                                <div className="ac-post"><AbilityTextsBlock texts={item.texts} /></div>
                                            )}
                                            {posting === item.key && (
                                                <form className="ac-post" onSubmit={(e) => { e.preventDefault(); void post(item); }}>
                                                    <label className="ws-param-label" htmlFor={`ac-note-${item.key}`}>说明：这项能力是什么、给哪个派系用（最多 {NOTE_MAX} 个字，可以不写）</label>
                                                    <textarea id={`ac-note-${item.key}`} className="field-input ac-note" value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
                                                    <small className="muted">
                                                        这份代码（{kb(item.code)}）和说明会发到服务器上，服务器不运行它。<b>投稿会公开在 GitHub 上：每周同步一次，变成一条谁都能看的 PR，里面有代码、你的昵称和这段说明。</b>
                                                        {item.texts !== undefined
                                                            ? `检查时收的文案（${textsCount(item.texts)} 句）一起带上，管理员不读代码也能看措辞。`
                                                            : "这一项是以前存的，没有收文案；想带上，把它放进框里再检查一次。"}
                                                        {latest(item.key) !== undefined && isOpen(latest(item.key)!.status) && "你上次投的那一份还没处理完，这一次是换成新的一版。"}
                                                    </small>
                                                    <div className="ac-editor-buttons">
                                                        <button type="submit" className="ui-btn ui-btn-sm ui-btn-primary" disabled={busy}>{busy ? "正在发…" : "发给管理员"}</button>
                                                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setPosting(null)}>不投了</button>
                                                    </div>
                                                </form>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {mine.length > 0 && (
                                <p className="muted ac-empty">
                                    这些能力只存在这个浏览器里，服务器和别人都看不到。用了它们的派系能预览、本地试玩、自检，存不到服务器上。
                                    <button type="button" className="ac-link" onClick={() => navigate({ name: "workshop", edit: true })}>去派系工坊的表单里用 →</button>
                                </p>
                            )}
                        </section>
                    </>
                )}

                {tab === "sent" && <SentList sent={sent} error={sentError} onChanged={() => void loadSent()} onNotice={setNotice} />}

                {tab === "examples" && (
                    <section className="ui-panel ui-pad">
                        <h3 className="ui-kicker">模板（{TEMPLATES.length}）</h3>
                        <p className="muted ac-empty">
                            给第一次写的人照着改的：每个都是一份完整、能通过检查的文件，要改哪几处写在开头的注释里。挑一个和你想做的最像的，点“用这个模板”。从上到下越来越难。
                        </p>
                        <ul className="ac-list">
                            {TEMPLATES.map((template) => (
                                <li key={template.key} className={shown === `t:${template.key}` ? "ac-open" : undefined}>
                                    <div className="ac-item-text">
                                        <b>{template.title}</b>
                                        <small>{template.want}</small>
                                        <small className="muted">会用到：{template.uses} · {kb(template.code)}</small>
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => setShown(shown === `t:${template.key}` ? null : `t:${template.key}`)}>{shown === `t:${template.key}` ? "收起" : "看代码"}</button>
                                    <button type="button" className="ui-btn ui-btn-sm ui-btn-primary" onClick={() => pickTemplate(template)}>用这个模板</button>
                                    {shown === `t:${template.key}` && <pre className="ac-code">{template.code}</pre>}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}

                {tab === "examples" && (
                    <section className="ui-panel ui-pad">
                        <h3 className="ui-kicker">范例（{EXAMPLES.length}）</h3>
                        <p className="muted ac-empty">这是网站自己在用的能力文件，清单里“学科”那一类的 {EXAMPLES.length} 项就是它们，比模板长、写得全。点“复制一份来改”，会改个名字放进“我的试跑”的框里。</p>
                        <ul className="ac-list">
                            {EXAMPLES.map((example) => (
                                <li key={example.key} className={shown === example.key ? "ac-open" : undefined}>
                                    <div className="ac-item-text">
                                        <b>{example.label}</b>
                                        <small className="muted"><code>{example.key}.js</code> · {categoryLabel(example.category)} · 出自{example.from} · {kb(example.code)}</small>
                                    </div>
                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => setShown(shown === example.key ? null : example.key)}>{shown === example.key ? "收起" : "看代码"}</button>
                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => downloadText(`${example.key}.js`, example.code)}>下载</button>
                                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => copyExample(example)}>复制一份来改</button>
                                    {shown === example.key && <pre className="ac-code">{example.code}</pre>}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}

                {tab === "guide" && (
                    <section className="ui-panel ui-pad">
                        <AbilityGuide
                            sample={EXAMPLES.find((e) => e.key === "scholarExtra")?.code ?? ""} part={part} onPart={setPart}
                            onUse={pickTemplate} onMine={() => setTab("mine")}
                        />
                    </section>
                )}
            </div>
        </Shell>
    );
}
