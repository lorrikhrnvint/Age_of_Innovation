// “写法说明”里给新手的四栏（12-16）：上手、查表、报错对照、让 AI 帮你写。完整的参考还在 AbilityGuide.tsx。
// 表里的东西都从 guideData.ts 和民间包里来（照引擎的类型写的），这里只管摆出来。
import { useMemo, useState, type ReactNode } from "react";
import { ABILITY_CATEGORIES, BROWSER_HELP, BUNDLE_KEYS, CATALOG, KIT, PROBLEM_HELP, categoryOf, problemHelp } from "@aoi/community";
import {
    CANNOT, DECISION_DOCS, ENGINE_DOCS, EVENT_DOCS, GIVE_PAY_DOCS, MODIFY_DOCS, PLAYER_DOCS, RESOURCE_DOCS, STATE_DOCS, STRUCTURE_DOCS, TEMPLATES, WORDS, buildAiPrompt,
    type Template,
} from "./guideData.ts";
import { copyText } from "./copy.ts";
import { downloadText } from "./proposals.ts";

/** 两列的表：左边是代码的样子，右边是说明 */
function Table({ rows, wide }: { rows: [string, ReactNode][]; wide?: boolean }) {
    return (
        <table className={wide === true ? "ac-table ac-table-wide" : "ac-table"}>
            <tbody>{rows.map(([name, text]) => <tr key={name}><th><code>{name}</code></th><td>{text}</td></tr>)}</tbody>
        </table>
    );
}

/** 上手：哪些做不了、十分钟做出第一项、挑模板、看懂一个文件、名词 */
export function GuideStart({ onUse, onAi }: { onUse: (template: Template) => void; onAi: () => void }) {
    const first = TEMPLATES[0];
    return (
        <div className="ac-guide">
            <section>
                <h3>先看一眼：这几类做不了</h3>
                <p>能力文件只能在引擎留了口子的地方起作用。下面这几类现在做不了，先别花时间：</p>
                <ul>{CANNOT.map(([what, why]) => <li key={what}><b>{what}</b>：{why}</li>)}</ul>
                <p>别的大多能做：改某个数、某件事发生以后给东西、加一个行动按钮、让玩家做选择、记数。拿不准的，在 QQ 群里问一句。</p>
            </section>

            <section>
                <h3>十分钟做出第一项能力</h3>
                <p>不用先看懂代码。照下面一步一步点，先让一项现成的能力跑起来，再把它改成你的。</p>
                <ol>
                    <li>
                        点上面的“模板和范例”，在第一个模板“{first?.title}”那一行点“用这个模板”。页面会回到“我的试跑”，代码已经在框里了，名字自动加了 <code>my</code>。
                        {first !== undefined && <button type="button" className="ui-btn ui-btn-sm ac-inline-btn" onClick={() => onUse(first)}>现在就用这个模板</button>}
                    </li>
                    <li>什么都先别改，点框下面的“检查，通过了就放进试跑清单”。等十几秒到半分钟，看到“通过了检查”，下面的试跑清单里多了一项。</li>
                    <li>
                        点试跑清单下面的“去派系工坊的表单里用 →”。在表单的“添加一项能力”下面点“改造、建造、升级时”，列出来的几项里有一项带“试跑”标记，点它就加上了；
                        加上以后可以改“少付几个金币”。再点页面上面的“试玩”开一局本地试玩：把一座工坊升成行会，看是不是少付了金币。
                    </li>
                    <li>
                        回到“能力代码”，在试跑清单里点“放进框里改”。改三处：<code>key</code>（名字）、<code>label</code> 和 <code>lines</code>（给人看的字）、<code>modify</code> 里的那一行（真正起作用的地方）。
                        每个模板开头的注释都写着“怎么改成你自己的”。
                    </li>
                    <li>再点“检查”（这时按钮上写的是“检查，通过了就换新版”）。名字没变是换成新的一版；名字改了是新的一项，原来那一项可以删掉。</li>
                    <li>没通过也不要紧：每条报错下面都写着“怎么改”。实在改不好，点“清空”，重新用模板。</li>
                </ol>
                <p>改代码时只记三件事：标点都用英文的（逗号、引号、括号）；括号要成对；名字的大小写要一模一样。</p>
            </section>

            <section>
                <h3>想做别的：挑一个最像的模板</h3>
                <p>每个模板都是一份完整、能通过检查的文件，要改的地方写在开头的注释里。从上到下越来越难：</p>
                <table className="ac-table ac-table-wide">
                    <tbody>
                        {TEMPLATES.map((t) => (
                            <tr key={t.key}>
                                <th>{t.title}</th>
                                <td>{t.want}<br /><small className="muted">会用到：{t.uses}</small></td>
                                <td className="ac-table-btn"><button type="button" className="ui-btn ui-btn-sm" onClick={() => onUse(t)}>用这个模板</button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <p>一项能力要用到两个模板里的东西（比如“某件事发生以后”加“让玩家选”）：先用一个，再把另一个里对应的那一段抄过来。</p>
                <p>
                    完全不会写代码：
                    <button type="button" className="ac-link ac-link-first" onClick={onAi}>让 AI 帮你写 →</button>
                </p>
            </section>

            {first !== undefined && (
                <section>
                    <h3>看懂一个文件</h3>
                    <p>
                        一个文件分两层。外面一层是“清单里的一行”：名字（<code>key</code>）、表单上的那句话（<code>label</code>）、让人填的数（<code>params</code>）。
                        里面的 <code>brick(params)</code> 是“这项能力做什么”：照表单里填的数，交出能力说明（<code>lines</code>）和真正起作用的那一部分。
                        <code>//</code> 后面的是注释，给人看的，写什么都行。
                    </p>
                    <pre className="ac-code">{first.code}</pre>
                </section>
            )}

            <section>
                <h3>名词</h3>
                <table className="ac-table"><tbody>{WORDS.map(([word, text]) => <tr key={word}><th>{word}</th><td>{text}</td></tr>)}</tbody></table>
            </section>
        </div>
    );
}

/** 查表：归哪一类、能改的数、会发生的事、玩家身上的数、局面、引擎函数、现成的决定 */
export function GuideTables() {
    const events = Object.entries(EVENT_DOCS);
    const eventRow = ([type, doc]: (typeof events)[number]): [string, ReactNode] => [type, (
        <>
            {doc.what}
            <br />
            <small className="muted">{Object.entries(doc.fields).map(([field, text]) => <span key={field} className="ac-pair"><code>e.{field}</code> {text}</span>)}</small>
        </>
    )];
    return (
        <div className="ac-guide">
            <section>
                <h3>一步里会发生的事</h3>
                <p>
                    <code>afterMove(state, seat, step)</code> 里的 <code>step.events</code> 是这一步里发生的每一件事。每件事都有 <code>type</code>（是哪一种），和下面列的几样。
                    挑出你要等的那一种：<code>{"step.events.filter((e) => e.type === \"upgraded\" && e.seat === seat && e.to === \"school\")"}</code>
                </p>
                <Table wide rows={events.filter(([, doc]) => doc.common === true).map(eventRow)} />
                <details>
                    <summary>不常用的 {events.filter(([, doc]) => doc.common !== true).length} 种</summary>
                    <Table wide rows={events.filter(([, doc]) => doc.common !== true).map(eventRow)} />
                </details>
                <p>
                    开局摆放的建筑也会有 <code>built</code>。只想算行动阶段的，用这一句看是不是开局摆放：
                </p>
                <pre className="ac-code">{"const isSetup = step.move.t === \"decide\" && (step.move.id.startsWith(\"initialWorkshop-\") || step.move.id.startsWith(\"setup-\"));"}</pre>
                <p>
                    建筑的种类：{Object.entries(STRUCTURE_DOCS).map(([key, name]) => <span key={key} className="ac-pair"><code>{key}</code> {name}</span>)}
                    <br />
                    四门学科：{Object.entries(KIT.science.label).map(([key, name]) => <span key={key} className="ac-pair"><code>{key}</code> {name}</span>)}
                </p>
            </section>

            <section>
                <h3>能改的 {Object.keys(MODIFY_DOCS).length} 个数</h3>
                <p>写成 <code>{"modify: { 名字: (base, ctx) => 新的数 }"}</code>。<code>base</code> 是引擎算出来的，<code>ctx</code> 里是当时的情况。不想改的时候把 <code>base</code> 原样返回。</p>
                <Table wide rows={Object.entries(MODIFY_DOCS).map(([key, doc]) => [key, <>{doc.what}<br /><small className="muted">{doc.shape}</small></>])} />
            </section>

            <section>
                <h3>玩家身上的数</h3>
                <p><code>const player = state.players[seat];</code> 以后，<code>player.coins</code> 就是他的金币。只能读，不能直接改：给东西、付东西看下面。</p>
                <Table rows={Object.entries(PLAYER_DOCS).map(([key, text]) => [`player.${key}`, text])} />
            </section>

            <section>
                <h3>给东西、付东西</h3>
                <p>一份资源写成 <code>{"{ coins: 2, tools: 1 }"}</code>。能写的：{BUNDLE_KEYS.map((key) => <span key={key} className="ac-pair"><code>{key}</code> {RESOURCE_DOCS[key]}</span>)}</p>
                <Table wide rows={Object.values(GIVE_PAY_DOCS).map((doc) => [doc.call, doc.what])} />
                <ul>
                    <li><b>前两样是局面和座位</b>（<code>state, seat</code>），不是玩家。资源的名字拼错了、个数不是 0 以上的整数，它们会当场报错，报的话里写着哪里不对。</li>
                    <li><b>先付再给</b>：照模板“能反复做的自由行动”写。在 <code>list</code> 里用 <code>{"kit.pay(state, seat, 费用) === null"}</code> 看付不付得起。</li>
                    <li><b>编号</b>：给东西、排决定都要起一个编号，写成 <code>{"`brick-${state.version}-你的名字`"}</code>。同一步里给两次的，后面再加点不一样的。</li>
                </ul>
            </section>

            <section>
                <h3>局面里用得着的</h3>
                <Table rows={Object.entries(STATE_DOCS).map(([key, text]) => [`state.${key}`, text])} />
            </section>

            <section>
                <h3>常用的引擎函数</h3>
                <p>前面都要写 <code>kit.engine.</code>，比如 <code>kit.engine.structuresOf(state, seat)</code>。</p>
                <Table wide rows={Object.values(ENGINE_DOCS).map((doc) => [doc.call, doc.what])} />
            </section>

            <section>
                <h3>现成的决定</h3>
                <p>往 <code>state.pending</code> 最前面放一个，引擎会问玩家、照规矩做完：<code>{"return { state: { ...state, pending: [决定, ...state.pending] }, events: [] };"}</code></p>
                <Table wide rows={Object.values(DECISION_DOCS).map((doc) => [doc.write, doc.what])} />
            </section>

            <section>
                <h3>表单里放在哪一类</h3>
                <p><code>category</code> 只能写下面的一个：</p>
                <p>{ABILITY_CATEGORIES.map((c) => <span key={c.key} className="ac-pair"><code>{c.key}</code> {c.label}</span>)}</p>
            </section>

            <section>
                <h3>全部已登记清单（共 {CATALOG.filter((i) => i.legacy !== true).length} 项：开局清单与原子化能力清单）</h3>
                <p>列出当前派系工坊开局清单与能力清单中的全部可用积木（含引擎内建项、通用积木与原子化能力文件；已拆分的旧复合兼容项不再列入），按分类分组；写新能力前可以先查这里，避免重名或重复造轮子。</p>
                {ABILITY_CATEGORIES.map((cat) => {
                    const items = CATALOG.filter((item) => item.legacy !== true && categoryOf(item) === cat.key);
                    if (items.length === 0) return null;
                    return (
                        <details key={cat.key} open={cat.key === "opening"}>
                            <summary>{cat.key === "opening" ? "开局清单" : cat.label}（<code>{cat.key}</code>，{items.length} 项）</summary>
                            <Table
                                wide
                                rows={items.map((item): [string, ReactNode] => [
                                    item.key,
                                    <>
                                        {item.label}
                                        <br />
                                        <small className="muted">
                                            出处：{item.from} · 类型：{item.kind === "def" ? "引擎数值表（def）" : "能力积木/文件（code）"}
                                            {item.usesSpecial !== undefined ? " · 占八边形特殊行动" : ""}
                                        </small>
                                    </>,
                                ])}
                            />
                        </details>
                    );
                })}
            </section>
        </div>
    );
}

/** 报错对照：每一种报错是什么意思、怎么改。上面的框里贴一条报错，直接给出它的解释；写几个字，只留有这几个字的 */
export function GuideErrors() {
    const [text, setText] = useState("");
    const query = text.trim();
    /** 贴进来的是一整条报错：和检查结果里写的是同一句解释 */
    const exact = query === "" ? null : problemHelp(query);
    const has = (entry: { match: RegExp; looks: string; help: string }) => query === "" || entry.match.test(query) || entry.looks.includes(query) || entry.help.includes(query);
    const shown = PROBLEM_HELP.filter(has);
    const browser = BROWSER_HELP.filter(has);
    return (
        <div className="ac-guide">
            <section>
                <h3>报错对照</h3>
                <p>检查没通过时，每条报错下面已经写着“怎么改”。这里是全部 {PROBLEM_HELP.length} 种，可以把报错贴进来找：</p>
                <input className="field-input" value={text} placeholder="把一条报错贴在这里，或者写几个字" aria-label="找一条报错的解释" onChange={(e) => setText(e.target.value)} />
                {exact !== null && <p className="ac-help ac-help-found" role="status">怎么改：{exact}</p>}
                {query !== "" && shown.length === 0 && browser.length === 0 && <p className="muted">没找到。把这条报错发到 QQ 群里，说明里会补上。</p>}
                {shown.length > 0 && (
                    <table className="ac-table ac-table-wide">
                        <tbody>{shown.map((entry) => <tr key={entry.looks}><th>{entry.looks}</th><td>{entry.help}</td></tr>)}</tbody>
                    </table>
                )}
            </section>
            {browser.length > 0 && (
                <section>
                    <h3>后面跟着的那句英文</h3>
                    <p>“运行不了”“时报错”后面的英文是浏览器报的。最常见的几句：</p>
                    <table className="ac-table ac-table-wide">
                        <tbody>{browser.map((entry) => <tr key={entry.looks}><th>{entry.looks}</th><td>{entry.help}</td></tr>)}</tbody>
                    </table>
                </section>
            )}
        </div>
    );
}

/** 让 AI 帮你写：写想做什么 → 复制提示词 → 贴给 AI → 把它写的贴回来检查 */
export function GuideAi({ onMine }: { onMine: () => void }) {
    const [idea, setIdea] = useState("");
    const [copied, setCopied] = useState<"" | "ok" | "bad">("");
    const prompt = useMemo(() => buildAiPrompt(idea), [idea]);
    const copy = async () => setCopied((await copyText(prompt)) ? "ok" : "bad");
    return (
        <div className="ac-guide">
            <section>
                <h3>让 AI 帮你写</h3>
                <p>
                    不会写代码也能做能力：把你想做的能力用大白话写下来，连同这里准备好的一段“提示词”一起交给一个 AI 助手（你平时用的那个就行），它写出代码，你贴回来检查。
                    提示词里已经带了这个网站的全部规矩、能用的东西和三份范例，不用你自己解释。
                </p>
                <p className="ws-problems ac-warning" role="note">
                    AI 写的代码也在你的浏览器里运行，和别人发来的代码是一回事。检查会拦住碰网络、碰页面的写法，但这只是提醒，不是保证。
                    用你信得过的 AI 助手；要投稿的话，管理员上线之前会把代码看一遍。
                </p>
            </section>

            <section>
                <h3>第一步：写下你想做的能力</h3>
                <p>写清楚四件事：<b>什么时候</b>（每轮开始？我建了什么的时候？我点一个按钮？）、<b>得到什么或者付出什么</b>、<b>有没有次数限制</b>（每轮一次？不限？）、要是一个按钮的话<b>算不算主行动</b>。</p>
                <textarea
                    className="field-input ac-note" value={idea} maxLength={1000} aria-label="我想做的能力"
                    placeholder={"比如：每当我把一座行会升成学校，得 2 分。\n或者：每轮一次的特殊行动，不算主行动：付 1 个学者，得 4 金币。"}
                    onChange={(e) => { setIdea(e.target.value); setCopied(""); }}
                />
                <ul>
                    <li>写得好的：“每当我组成一座城市，另外得 3 金币和 1 本任选颜色的书。”</li>
                    <li>写得不够的：“让我的派系经济更强。”——AI 只能瞎猜，写出来的多半不是你要的。</li>
                </ul>
            </section>

            <section>
                <h3>第二步：复制提示词，贴给 AI</h3>
                <div className="ac-editor-buttons">
                    <button type="button" className="ui-btn ui-btn-primary" onClick={() => void copy()}>复制提示词</button>
                    <button type="button" className="ui-btn" onClick={() => downloadText("aoi-ability-prompt.txt", prompt, "text/plain")}>下载成 .txt</button>
                    <small className="muted">
                        {copied === "ok" ? "复制好了：到 AI 助手那边粘贴、发送" : copied === "bad" ? "没复制成（浏览器不让）：点“下载成 .txt”，打开以后全选复制" : `一共约 ${Math.round(prompt.length / 100) / 10} 千字，${idea.trim() === "" ? "上面还没写想做什么（也可以贴过去以后再补）" : "已经带上了你写的那段"}`}
                    </small>
                </div>
                <details>
                    <summary>看看提示词里写了什么</summary>
                    <pre className="ac-code">{prompt}</pre>
                </details>
            </section>

            <section>
                <h3>第三步：把它写的代码贴回来检查</h3>
                <ol>
                    <li>AI 会回一段代码。把代码块里的<b>全部</b>内容复制下来（从 <code>export default function</code> 到最后一个 <code>{"}"}</code>）。</li>
                    <li>
                        回到“我的试跑”，贴进框里，点“检查”。
                        <button type="button" className="ac-link" onClick={onMine}>去我的试跑 →</button>
                    </li>
                    <li>没通过：点检查结果里的“复制报错，贴给 AI”，回到和 AI 的同一个对话里粘贴。它改好以后再贴回来检查。来回两三次是正常的。</li>
                    <li>
                        通过以后<b>一定要自己试玩一遍</b>：去派系工坊的表单里把它加上（“添加一项能力”下面，带“试跑”标记的那一项），点“试玩”。检查只保证这项能力不会把游戏弄坏，不保证它做的事就是你想的那样。
                        效果不对就把“哪里不对、应该是什么样”告诉 AI，让它改。
                    </li>
                </ol>
                <p>AI 说“做不了”的时候多半是真的做不了：对一下“上手”那一栏最前面列的几类。</p>
            </section>
        </div>
    );
}
