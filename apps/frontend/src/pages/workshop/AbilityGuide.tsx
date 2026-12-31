// “能力代码”页里的“写法说明”（M7-5 第 4、5 步；12-16 分成了五栏）。和 docs/《能力文件怎么写》是同一份内容，改一边记得改另一边。
//   上手、查表、报错对照、让 AI 帮你写：GuideParts.tsx（给第一次写的人）
//   完整参考：这个文件里原来的那一份（一样一样列全）
// 清单里有哪几类、引擎让改哪几个数、工具箱里有什么，是照代码里现在的东西列的（类型对不上这里编不过），不会和实际的脱节。
import { ABILITY_CATEGORIES, ABILITY_SOURCE_MAX, KIT_VERSION, type Kit } from "@aoi/community";
import { GuideAi, GuideErrors, GuideStart, GuideTables } from "./GuideParts.tsx";
import { GIVE_PAY_DOCS, MODIFY_DOCS, type Template } from "./guideData.ts";

/** 引擎让派系改的数：每一个是什么 */
const MODIFY: Record<string, string> = Object.fromEntries(Object.entries(MODIFY_DOCS).map(([key, doc]) => [key, doc.what]));

export type GuidePart = "start" | "tables" | "errors" | "ai" | "reference";
const PARTS: [GuidePart, string][] = [["start", "上手"], ["tables", "查表"], ["errors", "报错对照"], ["ai", "让 AI 帮你写"], ["reference", "完整参考"]];

/** 给一份资源、付一份资源（第 2 版加的，直接在 kit 上） */
const KIT_GIVE_PAY: Record<string, string> = Object.fromEntries(Object.entries(GIVE_PAY_DOCS).map(([key, doc]) => [key, `${doc.call}：${doc.what}`]));
const KIT_SCIENCE: Record<keyof Kit["science"], string> = {
    lower: "lower(state, seat, 学科, 几级)：在一门学科上降几级，最低到 0。降级只走它（从 12 级降下来要把 12 级的位置空出来）",
    crossedDown: "crossedDown(from, to)：从 from 级降到 to 级，往下越过了哪几个能量格（3、5、7、12 级里的哪几个）",
    canRise: "canRise(state, seat, 学科)：这门学科现在还升得动吗",
    label: "label：四门学科的名字（banking → 银行……）",
};
const KIT_EFFECT: Record<keyof Kit["effect"], string> = {
    params: "params(前缀, 表单上的字)：参数表里的一份“效果”（一份资源、附楼、任选学科、一门学科、免费铲子、能力板块，6 个参数）",
    isEmptyParams: "isEmptyParams(params, 前缀)：填的这一份效果是不是什么都没填（check 里用）",
    of: "of(params, 前缀)：从填的参数里取出这一份效果",
    isEmpty: "isEmpty(效果)：取出来的效果是不是什么都没有",
    give: "give(state, seat, 效果, 编号前缀)：把效果给出去。资源马上加；学科、铲子、能力板块排成决定。只给一份资源的用上面的 kit.give 就行",
    describe: "describe(效果)：写成一句话（“2 工具、一门学科前进 3 级”）",
    describeGain: "describeGain(一份资源)：写成“3 金币、1 工具”",
    toEngineBundle: "toEngineBundle(一份资源)：记录里的写法 → 引擎的写法",
    gainMax: "gainMax：“得到一份资源”每样最多几个",
};
const KIT_SPECIAL: Record<keyof Kit["special"], string> = {
    used: "used(player)：派系特殊行动这一轮做过了没有（以 specialsUsed 的 \"faction\" 为唯一事实源）",
    mark: "mark(state, seat, true / false)：记上、清掉“这一轮做过了”",
    common: "common：每轮开始清掉“做过了”、玩家卡片上的那一行。占八边形的能力把它展开放进 brick 返回的东西里（...kit.special.common）",
    head: "head(是不是主行动)：能力说明的开头“派系特殊行动（每轮一次）”，不算主行动的会写明",
};
const KIT_CITY: Record<keyof Kit["city"], string> = {
    clusters: "clusters(state, seat, hexes, river?)：按当前桥、虚拟桥与隔河格把一组城市格子拆成连通簇",
    unmark: "unmark(state, ids)：清掉若干格子上的城市标记（建筑保留，自动跳过探险家外派工坊）",
    syncStacked: "syncStacked(state, seat)：一格两座（非外派工坊）时对齐两座建筑的城市编号",
    detach: "detach(state, seat, city, rest, opts)：从城市移除部分格子，若已拿片且分成 2 簇以上则返回拆簇决策",
    settleDecision: "settleDecision(key, prefix?)：生成标准的“挑一簇算在这座城的范围里，其余脱开城市并重整”专属决策处理器",
};
const KIT_EXT: Record<keyof Kit["ext"], string> = {
    get: "get(player, 名字)：读这项能力自己记在玩家身上的数据",
    set: "set(state, seat, 名字, 值)：写。名字用自己这项能力的名字开头，免得和别的能力撞上",
};

function Items({ of }: { of: Record<string, string> }) {
    return <ul>{Object.entries(of).map(([key, text]) => <li key={key}><code>{key}</code>　{text}</li>)}</ul>;
}

/** 工具箱里的几样：说明是“写法：做什么”，冒号前面的写法排成代码的样子 */
function Calls({ of }: { of: Record<string, string> }) {
    return (
        <ul>
            {Object.entries(of).map(([key, text]) => {
                const at = text.indexOf("：");
                return <li key={key}><code>{text.slice(0, at)}</code>　{text.slice(at + 1)}</li>;
            })}
        </ul>
    );
}

/**
 * 写法说明：上面一排分栏，下面是选中的那一栏。
 * sample：最短的一个范例文件的文字；onUse：把一个模板放进编辑框；onMine：回到“我的试跑”
 */
export function AbilityGuide({ sample, part, onPart, onUse, onMine }: {
    sample: string; part: GuidePart; onPart: (part: GuidePart) => void; onUse: (template: Template) => void; onMine: () => void;
}) {
    return (
        <>
            <div className="ui-seg ac-guide-parts" role="tablist" aria-label="写法说明的几栏">
                {PARTS.map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={part === id} className={part === id ? "on" : ""} onClick={() => onPart(id)}>{label}</button>
                ))}
            </div>
            {part === "start" && <GuideStart onUse={onUse} onAi={() => onPart("ai")} />}
            {part === "tables" && <GuideTables />}
            {part === "errors" && <GuideErrors />}
            {part === "ai" && <GuideAi onMine={onMine} />}
            {part === "reference" && <GuideReference sample={sample} />}
        </>
    );
}

/** 完整参考：每一样能写什么，一样一样列全（给已经会写的人查） */
function GuideReference({ sample }: { sample: string }) {
    return (
        <div className="ac-guide">
            <section>
                <h3>一项能力一个文件</h3>
                <p>
                    文件是浏览器能直接运行的 JS，文件名就是这项能力的名字（<code>scholarExtra.js</code>）。里面只有一个 <code>export default</code> 的函数，
                    参数是工具箱 <code>kit</code>，返回这项能力：清单里的那一行，加上照填的参数生成能力的代码。
                    要用的东西都从 <code>kit</code> 里拿，文件自己不引用（import）任何别的文件。类型可以写在注释里，不写也行：能运行，投稿也不要求写。
                </p>
                <p>最短的一个范例（派学者时多前进几级）：</p>
                <pre className="ac-code">{sample}</pre>
            </section>

            <section>
                <h3>文件里写什么</h3>
                <table className="ac-table">
                    <tbody>
                        <tr><th><code>key</code></th><td>名字。和文件名一样，小写字母开头，只用字母和数字，2~40 个字符，不能和清单里已有的重名。<b>定了就不能改</b>：派系的记录里写的就是它，改了名字，用它的派系就认不出这一项了</td></tr>
                        <tr><th><code>label</code></th><td>派系工坊表单里这一项的那句话（最多 120 个字）</td></tr>
                        <tr><th><code>from</code></th><td>出自哪个派系（最多 40 个字）</td></tr>
                        <tr><th><code>category</code></th><td>表单里放在哪一类：{ABILITY_CATEGORIES.map((c) => <span key={c.key} className="ac-pair"><code>{c.key}</code> {c.label}</span>)}</td></tr>
                        <tr><th><code>params</code></th><td>参数表（最多 40 个，没有参数写 <code>[]</code>）。表单照它画输入框，服务器照它校验。见下一节</td></tr>
                        <tr><th><code>brick(params)</code></th><td>照填的参数生成这项能力。见“brick 返回什么”</td></tr>
                        <tr><th>可选的几样</th><td>
                            <code>check(params)</code>：这一项单独的要求，不满足返回一句话（比如“一样东西都不换的不合法”）；
                            <code>usesSpecial(params)</code>：占不占派系板上的八边形（一个派系只能有一项占）；
                            <code>repeat</code>：一个派系能选好几次；<code>groups</code>：表单里成组的参数；<code>tidy</code>：规整用不着的参数。
                            写法看范例 <code>scienceTrade.js</code>、<code>scienceSwap.js</code>、<code>bookColorGain.js</code>
                        </td></tr>
                    </tbody>
                </table>
            </section>

            <section>
                <h3>参数的 6 种</h3>
                <table className="ac-table">
                    <tbody>
                        <tr><th><code>int</code></th><td>一个整数。写 <code>min</code>、<code>max</code>、<code>default</code>（0~99）</td></tr>
                        <tr><th><code>bool</code></th><td>勾选</td></tr>
                        <tr><th><code>bundle</code></th><td>一份资源。<code>max</code> 里写每样最多几个：<code>coins</code> 金币、<code>tools</code> 工具、<code>scholars</code> 学者、<code>power</code> 能量、<code>books</code> 书、<code>vp</code> 分、<code>unlocks</code> 解锁、<code>chronos</code> 时间旅行标记</td></tr>
                        <tr><th><code>byCount</code></th><td>按人数填的数（2、3、4、5 人各一个）。写 <code>min</code>、<code>max</code>、<code>default</code></td></tr>
                        <tr><th><code>pick</code></th><td>下拉框。<code>options</code> 里写 2~20 个 <code>{"{ value, label }"}</code>，<code>default</code> 是其中一个 value</td></tr>
                        <tr><th><code>multi</code></th><td>多选：<code>min</code>~<code>max</code> 里挑几个整数</td></tr>
                    </tbody>
                </table>
                <p>每个参数都要写 <code>key</code>（参数的名字）和 <code>label</code>（表单上的字）。</p>
            </section>

            <section>
                <h3>brick 返回什么</h3>
                <table className="ac-table">
                    <tbody>
                        <tr><th><code>lines</code></th><td>能力说明，一行一句，照填的数写出来。必须有</td></tr>
                        <tr><th><code>modify</code></th><td>改引擎算出来的数：<code>{"{ 改哪个数: (原来的数, 上下文) => 新的数 }"}</code>。能改的数见下面</td></tr>
                        <tr><th><code>afterMove</code></th><td><code>(state, seat, step)</code>：任何人走完一步以后。<code>seat</code> 是有这项能力的人，<code>step.actor</code> 是走这一步的人，<code>step.move</code>、<code>step.events</code> 是这一步的指令和发生的事。在这里给奖励、排决定</td></tr>
                        <tr><th><code>spadeInstead</code></th><td><code>(state, seat, decision)</code>：把发给自己的免费铲子决策替换成别的效果/决策；不管时返回 <code>null</code></td></tr>
                        <tr><th><code>roundStart</code></th><td><code>(state, seat)</code>：每轮开始、发收入之前</td></tr>
                        <tr><th><code>setupBefore</code></th><td><code>(state, seat)</code>：轮抽完成、开局摆放开始前（如女帝再挑 1 块宫殿板块），返回新的局面</td></tr>
                        <tr><th><code>setupDone</code></th><td><code>(state, seat)</code>：开局摆放结束时，写自己的初始数据。返回新的局面</td></tr>
                        <tr><th><code>draftExtra</code></th><td>轮抽开局给指定类别多摆几块，例如 <code>{"{ palaceTile: 1 }"}</code></td></tr>
                        <tr><th><code>spot</code></th><td>派系特殊行动八边形在角色卡上的比例位置：<code>{"{ x, y, d }"}</code></td></tr>
                        <tr><th><code>actions</code></th><td>专属行动：<code>{"{ 行动的名字: { list, apply } }"}</code>。<code>list(state, seat)</code> 现在能做就返回 <code>{"{ label, main, options? }"}</code>，不能做返回 <code>null</code>；<code>apply(state, seat, args)</code> 做。自由行动要有花费或者次数限制，不然电脑会一直做</td></tr>
                        <tr><th><code>decisions</code></th><td>专属决定：<code>{"{ 决定的名字: { title, choices, apply } }"}</code>。往 <code>state.pending</code> 里排一个 <code>{"{ id, seat, kind: \"faction\", key: 决定的名字, data }"}</code>，轮到回应时 <code>choices</code> 列选项、<code>apply</code> 照选的做</td></tr>
                        <tr><th><code>status</code></th><td><code>(player)</code>：玩家卡片上显示的几行</td></tr>
                    </tbody>
                </table>
                <p>
                    <code>afterMove</code>、<code>roundStart</code>、<code>apply</code> 都返回 <code>{"{ state, events }"}</code>：新的局面，和要写进日志的事。
                    局面不能就地改，要返回新的（<code>{"{ ...state, players: … }"}</code>）。行动、决定的名字用自己这项能力的名字开头。
                </p>
                <p>能改的数（<code>modify</code>）：</p>
                <Items of={MODIFY} />
            </section>

            <section>
                <h3>页面上的字是谁写的</h3>
                <table className="ac-table">
                    <tbody>
                        <tr><th>行动菜单的按钮</th><td><code>actions</code> 里 <code>list()</code> 返回的 <code>label</code>，和每种选法的 <code>label</code>；网页拼成“行动名：选法”</td></tr>
                        <tr><th>决定面板的标题、选项</th><td><code>decisions</code> 里的 <code>title</code>（最多 80 个字），和 <code>choices()</code> 返回的每个 <code>label</code></td></tr>
                        <tr><th>日志里“玩家1：……”</th><td>事件 <code>{"{ type: \"faction\", seat, text }"}</code> 里的 <code>text</code></td></tr>
                        <tr><th>卡片、说明、表单</th><td>玩家卡片上的几行是 <code>status</code>，能力说明是 <code>lines</code>，表单上的字是 <code>label</code> 和参数的 <code>label</code></td></tr>
                    </tbody>
                </table>
                <p>
                    “主行动 / 自由行动”的小字、格子的名字、日志里“做派系行动”这些是网页自己加的。按钮上的字尽量短（行动面板窄，长了会换行）；
                    同样的话不要在每个选项后面都写一遍，写在标题里或者最后一个选项上。
                </p>
                <p>
                    这些字上线以后还能改，不影响已有的派系和对局：存档里记的是名字和选了哪个值，不记按钮上的字。
                    不能改的是 <code>key</code>、行动和决定的名字、参数的名字、选法的 <code>args</code>、选项的 <code>value</code>。
                </p>
            </section>

            <section>
                <h3>工具箱 kit（第 {KIT_VERSION} 版）</h3>
                <p>能力文件只能用工具箱里的东西。工具箱只加不改：照现在的工具箱写的文件，以后不会因为工具箱变了就坏掉。</p>
                <p><code>kit.engine</code>　引擎公开的全部函数和常数：学科前进（<code>advanceScience</code>）、轨道免费前进（<code>advanceTrackFree</code>）、学科板上的数（<code>DISCIPLINES</code>、<code>SCIENCE_INCOME</code>）……用到哪个看范例里怎么用的。</p>
                <p><code>kit.give</code>、<code>kit.pay</code>　给一份资源、付一份资源（第 2 版加的）。写错了当场报一句看得懂的话：</p>
                <Calls of={KIT_GIVE_PAY} />
                <p><code>kit.science</code>　学科下降：</p>
                <Calls of={KIT_SCIENCE} />
                <p><code>kit.effect</code>　一份“效果”（表单里填的一份奖励）：</p>
                <Calls of={KIT_EFFECT} />
                <p><code>kit.special</code>　派系特殊行动（派系板上的八边形，每轮一次）：</p>
                <Calls of={KIT_SPECIAL} />
                <p><code>kit.city</code>　城市拆簇与重整（第 3 版加的，移塔、拆桥、搬建筑、收工坊共用）：</p>
                <Calls of={KIT_CITY} />
                <p><code>kit.ext</code>　在玩家身上记自己的数据：</p>
                <Calls of={KIT_EXT} />
            </section>

            <section>
                <h3>三条规矩</h3>
                <ol>
                    <li>结果只由传进来的局面决定：不读时间、不用随机数。这样存档才能重放、回放才对得上。</li>
                    <li>自己的数据只记在玩家身上（<code>kit.ext</code>），不记在文件里的变量上。</li>
                    <li>不引用别的文件，不碰网页和网络（<code>window</code>、<code>document</code>、<code>fetch</code>、<code>localStorage</code>……），不等（<code>async</code>、<code>setTimeout</code>）。</li>
                </ol>
                <p>检查时会查文件里有没有这些字样（注释里的不算），有就不收。文件最大 {ABILITY_SOURCE_MAX / 1024} KB。</p>
                <p>这是提醒，不是安全措施：试跑的代码只在上传的人自己的浏览器里运行，进网站的代码之前要有人看过。</p>
            </section>

            <section>
                <h3>一项能力能做什么，不能做什么</h3>
                <ul>
                    <li>能做的：上面 brick 返回的那几样。改那 {Object.keys(MODIFY_DOCS).length} 个数、每一步做完以后给奖励或者排决定、加专属行动和专属决定、在玩家卡片上写几行。</li>
                    <li><b>不能改开局摆放</b>（不放工坊、换成放别的建筑这一类）。那是“开局变体”的事，一个派系只能有一个，在派系工坊表单的“开局变体”里选。文件里写了 <code>setup</code> 会被查出来。</li>
                    <li>不能改引擎本身的规则。引擎没留口子的地方（比如吸能怎么算、回合计分板块怎么给分）改不了；真要改，得先在引擎里加口子。</li>
                    <li><b>名字定了不能改</b>，表单里的那句话、参数的范围以后也不要改小：别人已经存好的派系是照原来的填的。</li>
                </ul>
            </section>

            <section>
                <h3>怎么试</h3>
                <ol>
                    <li>在“我的试跑”里贴代码，或者选一个 <code>.js</code> 文件。名字不对、有不让用的字样，当场就写在框下面。</li>
                    <li>点“检查”。先看能不能加载、该写的写全了没有；都过了再照参数表拼几个只带这一项能力的派系（参数取默认、最小、最大、随机，最多 4 个），各打几局随机对局，看会不会把游戏弄坏。要十几秒到半分钟。</li>
                    <li>通过了就进试跑清单。派系工坊的表单里多这一项，带“试跑”标记：拼进派系里，能预览、本地试玩、自检，草稿留在这个浏览器里。</li>
                    <li>改了代码再点“检查”，名字一样就是换新版。</li>
                </ol>
                <p>
                    试跑的能力只存在这个浏览器里（按账户分开），不投稿的话服务器和别人都看不到。用了它的派系存不到服务器上，也进不了联机的房间：服务器不认识这项能力。
                    换了新版以后，以前用旧版打的本地试玩存档可能接不上。
                </p>
                <p>检查里电脑是随机走的，专属行动不一定每种都点到。结果里写着每个行动、决定用了几次；一次都没用到的，自己试玩时多点几下。</p>
                <p>
                    结果里还有“这几局里出现过的文案”：行动按钮、决定的标题和选项、日志里的那一行、玩家卡片上的几行，一组一组列出来，
                    超过 24 个字的按钮会标出来（行动面板窄，会换行）。试跑清单里每一项也能点“看文案”再看。
                </p>
            </section>

            <section>
                <h3>想让大家都能用：投稿</h3>
                <ol>
                    <li>试跑清单里，点这一项后面的“投稿”，写一段说明（这项能力是什么、给哪个派系用），发给管理员。检查时收的文案会一起带上，管理员不读代码也能看措辞。</li>
                    <li>代码和说明存在服务器上，服务器不运行它。<b>投稿会公开在 GitHub 上：每周同步一次，变成一条谁都能看的 PR，里面有代码、你的昵称和这段说明。</b>“我的投稿”里会出现它的链接。</li>
                    <li>管理员在 GitHub 上看代码，看过以后合并、部署。这之后所有人的清单里才有这一项。</li>
                    <li>进展在“我的投稿”里看：收到、在做、已上线、不做，和管理员的留言。还没处理完的可以撤回；改了代码再投同一个名字，是换成新的一版。</li>
                </ol>
                <p>
                    上线以后名字不变，所以你试跑时做的派系草稿原样就能存到服务器上。那时表单里用的是网站上的那一份，试跑清单里你存的那一份会写着“已经上线了”，可以删掉。
                    管理员放进去之前可能会改按钮上、日志里的措辞；名字、参数不会改。
                    一个账户同时最多有 10 份没处理完的投稿，一小时最多投 20 次。已经上线的能力想改：复制一份换个名字来试，投稿时在说明里写明是改哪一项。
                </p>
            </section>
        </div>
    );
}
