// 检查报的每一种问题是什么意思、怎么改（12-16）。给第一次写能力文件的人看：“能力代码”页在每条报错下面显示这里的解释，
// “写法说明 → 报错对照”列的也是这一张表。
// 报错的原文在 load.ts（文字、格式）、trial.ts（拼派系）、accept/index.ts（打起来出的错）；这里照原文里的几个字认。
// 那几个文件改了措辞，这里要跟着改：test/abilityHelp.test.ts 把每一种报错都造出来查一遍，漏了会不过。

export interface ProblemHelp {
    /** 报错里有这几个字就是这一种 */
    match: RegExp;
    /** 报错对照表里这一行的名字（报错原文的开头，或者它的样子） */
    looks: string;
    /** 是什么意思、怎么改 */
    help: string;
}

const NAME_RULE = "名字的规矩：小写字母开头，后面只用英文字母和数字，2~40 个字符。比如 myAbility、fastGuild2；不能有中文、空格、下划线、连字符";
const WORDS = "这个词出现在代码里的任何地方都算（变量名、按钮上的字里也算），只有注释里的不算。换一个名字或者说法";

/** 靠前的先认：一条报错只用第一个对得上的解释 */
export const PROBLEM_HELP: readonly ProblemHelp[] = [
    // ---------- 文件的文字（load.ts 的 sourceProblems） ----------
    { match: /文件太大了/, looks: "文件太大了", help: "一份能力文件最多 64 KB。正常的能力只有几 KB：看看是不是贴进了别的东西，或者一个文件里写了好几项能力（一项能力一个文件）。" },
    { match: /文件里要有 export default function/, looks: "文件里要有 export default function ability(kit) { … }", help: "整个文件要是这个样子：export default function ability(kit) { return { … }; }。最省事的办法是从模板开始改，不要动第一行和最后的括号。" },
    { match: /不要再 export 别的/, looks: "除了 export default 的那个函数，不要再 export 别的", help: "文件里只能有开头那一个 export default。别的 export 删掉；要用的小帮手写在 ability(kit) 这个函数里面。" },
    { match: /不能引用（import）/, looks: "不能引用（import）别的文件", help: `能力文件不能引用别的文件，要用的函数都从 kit 里拿（比如 kit.give、kit.pay）。${WORDS}。` },
    { match: /不能引用（require）/, looks: "不能引用（require）别的文件", help: "和 import 一样：要用的东西都从 kit 里拿，不能自己去引用。" },
    { match: /不能碰网页/, looks: "不能碰网页（window、document、self、location、history……）", help: `能力只管算游戏里的事，不能碰页面。${WORDS}：比如把变量名 history 改成 past，self 改成 me。` },
    { match: /不能用网络和后台线程/, looks: "不能用网络和后台线程（fetch、Worker……）", help: `能力不能联网。${WORDS}。` },
    { match: /不能读写浏览器里存的东西/, looks: "不能读写浏览器里存的东西（localStorage、cookie……）", help: "要记数据，用 kit.ext.set 记在玩家身上（看模板“记一个数”），不能存在浏览器里。" },
    { match: /不能用 eval、Function/, looks: "不能用 eval、Function", help: `不能把文字当代码运行。${WORDS}（大写 F 开头的 Function 才算）。` },
    { match: /不能碰服务器的东西/, looks: "不能碰服务器的东西（process）", help: `${WORDS}：比如把变量名 process 改成 handle。` },
    { match: /不能读时间/, looks: "不能读时间（Date、performance）", help: "同一局存档重放一遍，结果要一模一样，所以不能看现在几点。要算“第几轮”，用 state.round。" },
    { match: /不能用随机数/, looks: "不能用随机数（Math.random、crypto）", help: "同一局存档重放一遍，结果要一模一样，所以不能掷骰子。要“随便挑一个”，改成让玩家自己选（看模板“让玩家从几样里选”）。" },
    { match: /不能等（async/, looks: "不能等（async、await、Promise、setTimeout……）", help: "引擎来问的时候要当场给出结果，不能等一会儿再给。把这些词删掉，函数直接 return 结果。" },
    // ---------- 名字（load.ts 的 abilityNameProblems） ----------
    { match: /没找到这项能力的名字/, looks: "没找到这项能力的名字", help: "文件里要有一行 key: \"你起的名字\"（名字两边是英文的引号）。" + NAME_RULE + "。" },
    { match: /名字“.*”不合规矩/, looks: "名字“……”不合规矩", help: NAME_RULE + "。" },
    { match: /文件名“.*”要和里面写的名字一样/, looks: "文件名“……”要和里面写的名字一样", help: "上传的文件叫 xxx.js，文件里的 key 就要是 \"xxx\"。把文件改个名字，或者把 key 改成文件名。直接把代码贴进框里就不查文件名。" },
    { match: /清单里已经有“.*”这一项/, looks: "清单里已经有“……”这一项", help: "这个名字被网站上已有的能力用了。把 key 换一个（前面加 my 就行）；actions、decisions 里用这个名字开头的也一起换。" },
    // ---------- 加载（load.ts 的 loadAbility） ----------
    {
        match: /这个文件运行不了/, looks: "这个文件运行不了：……",
        help: "代码本身有写错的地方，浏览器读不下去。后面那句英文是浏览器报的：Unexpected token、Unexpected end of input 是括号、逗号、引号多了或者少了（对着模板数一数）；"
            + "xxx is not defined 是用了一个没有的名字（拼错了，或者忘了写 kit.）。标点要用英文的：中文的逗号、引号、括号都不行。",
    },
    // ---------- 交出来的东西（load.ts 的 abilityProblems） ----------
    { match: /export default 的函数要返回一个/, looks: "export default 的函数要返回一个 { key, label, … }", help: "ability(kit) 里要 return 一个 { key, label, from, category, params, brick }。常见的原因：忘了写 return，或者 return 后面直接换了行。" },
    { match: /^不认识“.*”这一样/, looks: "不认识“……”这一样", help: "最外面那一层只能写这几样：key、label、from、category、params、check、usesSpecial、repeat、groups、tidy、brick。多半是拼错了，或者把该写在 brick 里面的东西（lines、modify、afterMove……）写到了外面。" },
    { match: /^名字（key）要用小写字母开头/, looks: "名字（key）要用小写字母开头……", help: NAME_RULE + "。" },
    { match: /要写表单里的那句话（label）/, looks: "要写表单里的那句话（label）", help: "label: \"……\" 是派系工坊表单里这一项的那句话，不能空着，最多 120 个字。" },
    { match: /要写出自哪个派系（from）/, looks: "要写出自哪个派系（from）", help: "from: \"……\" 写这项能力出自哪个派系，给人看的，不能空着，最多 40 个字。没有出处就写“自创”。" },
    { match: /归哪一类（category）/, looks: "归哪一类（category）要是这几个里的一个", help: "category 决定这一项在表单里放在哪一类，只能写报错里列的那几个英文词（比如 build、income、action）。每个词是哪一类：看“查表”。" },
    { match: /参数表（params）要是一个列表/, looks: "参数表（params）要是一个列表", help: "params 写成 [ { … }, { … } ]，最多 40 个。表单里什么都不用填的能力写 params: []，不能不写。" },
    { match: /参数要写成 \{ key, label, kind/, looks: "第 N 个参数要写成 { key, label, kind, … }", help: "params 里的每一个都是 { key: \"名字\", label: \"表单上的字\", kind: \"int\", … }。看看是不是少了花括号，或者两个参数之间多了、少了逗号。" },
    { match: /参数的名字（key）要用小写字母开头/, looks: "第 N 个参数的名字（key）要用小写字母开头", help: "参数的名字和能力的名字一样的规矩：小写字母开头，只用英文字母和数字（可以只有一个字母）。" },
    { match: /参数要写表单上的那句话（label）/, looks: "第 N 个参数要写表单上的那句话（label）", help: "每个参数都要有 label: \"……\"：表单上这个输入框前面的字，不能空着，最多 80 个字。" },
    { match: /参数要写 min、max、default/, looks: "第 N 个参数要写 min、max、default", help: "整数（int）和按人数填的数（byCount）要写三个数：最小 min、最大 max、默认 default，都是 0~99 的整数，而且 min ≤ default ≤ max。" },
    { match: /参数的 max 要写每样资源最多几个/, looks: "第 N 个参数的 max 要写每样资源最多几个", help: "一份资源（bundle）要写 max: { coins: 3, tools: 2 } 这样：哪几样能填、每样最多几个。能写的：coins 金币、tools 工具、scholars 学者、power 能量、books 书、vp 分、unlocks 解锁。" },
    { match: /参数的 options 要写 2~20 个/, looks: "第 N 个参数的 options 要写 2~20 个 { value, label }", help: "下拉框（pick）要写 options: [ { value: \"a\", label: \"表单上的字\" }, … ]，2~20 个。value 是给代码看的记号，label 是给人看的字，都不能空。" },
    { match: /参数的 options 里 value 不能重复/, looks: "第 N 个参数的 options 里 value 不能重复", help: "下拉框里每个选项的 value 要不一样。" },
    { match: /参数的 default 要是 options 里的一个 value/, looks: "第 N 个参数的 default 要是 options 里的一个 value", help: "下拉框的 default 写默认选哪个：要和某一个选项的 value 一字不差。" },
    { match: /参数要写 min、max（0~99 的整数，min ≤ max/, looks: "第 N 个参数要写 min、max（多选）", help: "多选（multi）是在 min~max 这一串整数里勾几个，两个数都要写，最多隔 20。" },
    { match: /参数的 kind 要是/, looks: "第 N 个参数的 kind 要是 int、bool、bundle、byCount、pick、multi 里的一种", help: "kind 是这个参数在表单上长什么样：int 一个整数、bool 勾选框、bundle 一份资源、pick 下拉框、byCount 按人数填的数、multi 多选。只能写这六个词，两边要有引号。" },
    { match: /参数的名字（key）不能重复/, looks: "参数的名字（key）不能重复", help: "params 里有两个参数的 key 一样。改掉一个；brick 里用到它的地方（params.名字）也跟着改。" },
    { match: /^repeat 要写/, looks: "repeat 要写 { max, sameAs, label, order }", help: "repeat 是“一个派系能选好几次”的高级写法，新手用不着：删掉这一项就行。真要用，照范例 scienceTrade.js 写。" },
    { match: /^groups 要写/, looks: "groups 要写 { keys, shown }", help: "groups 是“表单里成组显示的参数”的高级写法，新手用不着：删掉这一项就行。真要用，照范例 scienceSwap.js 写。" },
    { match: /要有 brick\(params\)/, looks: "要有 brick(params)", help: "少了 brick(params) { return { lines: [\"……\"], … }; } 这一段：它照表单里填的数生成能力。看看是不是拼错了，或者写到了别的括号里面。" },
    {
        match: /照(默认的|这组)参数生成能力时出错了/, looks: "照默认的参数生成能力时出错了：……",
        help: "运行 brick(params) 的时候出错了。后面那句英文是浏览器报的：xxx is not defined 是用了没有的名字（拼错了，或者忘了写 kit.）；"
            + "Cannot read properties of undefined 是从一个没有的东西上取值，多半是 params.名字 和参数表里的 key 对不上。",
    },
    { match: /brick\(params\) 要返回一个/, looks: "brick(params) 要返回一个 { lines, … }", help: "brick 里要 return { lines: [\"能力说明\"], … }。常见的原因：忘了写 return。" },
    { match: /不能改开局摆放（setup）/, looks: "能力文件不能改开局摆放（setup）", help: "开局放什么建筑是“开局变体”的事，在派系工坊表单里选，能力文件管不了。把 setup 这一项删掉。" },
    { match: /brick 返回的东西里不认识/, looks: "brick 返回的东西里不认识“……”", help: "brick 返回的东西里只能写：lines、modify、afterMove、spadeInstead、roundStart、setupBefore、setupDone、actions、decisions、status、palaceDraftExtra、draftExtra、stackedBuild、stackedUpgrade、outpostBuild、besideBonusTile、spot。多半是拼错了（大小写也要一样）。" },
    { match: /^(palaceDraftExtra|stackedBuild|stackedUpgrade|outpostBuild|besideBonusTile) 要是 true 或 false$/, looks: "palaceDraftExtra / stackedBuild / stackedUpgrade / outpostBuild / besideBonusTile 要是 true 或 false", help: "这几个是布尔开关，只能写 true 或 false（不要加引号）。" },
    { match: /^draftExtra 要写成/, looks: "draftExtra 要写成 { 类别: 正整数 }", help: "draftExtra 用来在轮抽开局给某一类多摆几块（比如 { palaceTile: 1 } 给宫殿板块多摆 1 块）。" },
    { match: /^spot 要写成/, looks: "spot 要写成 { x, y, d }", help: "spot 是派系板上特殊行动八边形的位置：x、y 是中心占图宽高的比例（0~1），d 是八边形直径占图宽的比例（正数），可选写 aspect、hot。" },
    { match: /brick 要返回能力说明 lines/, looks: "brick 要返回能力说明 lines", help: "lines 是派系板上的能力说明，写成 lines: [\"一句话\"]：至少一句，不能是空的，每句最多 300 个字。" },
    { match: /^modify 要写成/, looks: "modify 要写成 { 改哪个数: 函数 }", help: "写成 modify: { upgradeCost: (base, ctx) => 新的数 } 这个样子。看模板“改一个数”。" },
    { match: /^modify 里不认识/, looks: "modify 里不认识“……”", help: "能改的数只有报错里列的那几个，名字要一字不差（大小写也要一样）。每个是什么：看“查表”。别的数引擎没留口子，能力文件改不了。" },
    { match: /^(actions|decisions) 要写成/, looks: "actions（decisions）要写成 { 名字: { … } }", help: "写成 actions: { 行动的名字: { list, apply } }、decisions: { 决定的名字: { title, choices, apply } }。看模板“每轮一次的特殊行动”“让玩家从几样里选”。" },
    { match: /^(actions|decisions) 里的名字/, looks: "actions（decisions）里的名字“……”要用小写字母开头", help: "行动、决定的名字和能力的名字一样的规矩。习惯上用自己的 key 开头（比如 myAbilityPick），免得和别的能力撞上。" },
    { match: /^actions\.\S+ 要有/, looks: "actions.名字 要有 list、apply", help: "一个行动要写两样：list(state, seat) 现在能不能做（能做返回 { label, main }，不能做返回 null）；apply(state, seat, args) 做了以后怎么样（返回 { state, events }）。" },
    { match: /^decisions\.\S+ 要有/, looks: "decisions.名字 要有 title、choices、apply", help: "一个决定要写三样：title 面板上的标题（最多 80 个字）；choices(state, seat, decision) 有哪些选项；apply(state, seat, decision, value) 选了以后怎么样。" },
    { match: /要是函数$/, looks: "…… 要是函数", help: "这一项要写成函数，比如 afterMove(state, seat, step) { … } 或者 check: (p) => …。看看是不是写成了别的东西，或者括号没配对。" },
    // ---------- 拼派系来试（trial.ts） ----------
    { match: /都不合法，没法拼派系来试/, looks: "照参数表填了 N 种参数都不合法，没法拼派系来试", help: "你写的 check 把所有填法都拦下了。看看 check 的条件是不是写反了：合法的时候要返回 null，不合法才返回一句话。" },
    { match: /清单里没有“.*”这一项/, looks: "清单里没有“……”这一项", help: "检查的时候这项能力没登记上。再点一次“检查”；还是这样就把代码下载下来，在 QQ 群里问一下。" },
    // ---------- 打起来出的错（accept/index.ts）。报错开头写着是哪一种打法、第几步 ----------
    {
        match: /重放/, looks: "……重放：……　/　同一局重放，结果不一样",
        help: "同一局照原样再走一遍，结果不一样，或者走不下去了：代码里有不由局面决定的东西。"
            + "最常见：把数据记在了文件里的变量上（要用 kit.ext 记在玩家身上）；就地改了传进来的 state 或者 player（要造新的：{ ...state, … }）。",
    },
    {
        match: /走了 \d+ 步还没结束/, looks: "第 N 步：走了 … 步还没结束",
        help: "这一局一直打不完：多半是有一个不花东西、能一直做的自由行动，电脑就一直点。给它加上“每轮最多几次”（看模板“能反复做的自由行动”）。"
            + "注意开了“无视资源”的电脑付东西不花钱，所以光有花费不够，要有次数限制。",
    },
    {
        match: /没有能做的事，卡住了/, looks: "第 N 步：座位 … 没有能做的事，卡住了（等着的决策：faction）",
        help: "排了一个决定，可是一个能选的选项都没有，游戏就卡住了。括号里是 faction 的话，就是你的决定：choices 返回了空的。保证至少有一个选项（比如加一个“不要”），或者没得选的时候就不要排这个决定。",
    },
    {
        match: /kit\.give：/, looks: "……kit.give：……",
        help: "给东西的那一句写错了，冒号后面写着哪里不对。写法是 kit.give(state, seat, { coins: 2, vp: 1 }, 编号)："
            + "资源的名字只能是 coins、tools、scholars、power、books、vp、unlocks（都带 s，除了 power、vp），个数是 0 以上的整数，books 写数字（任选颜色）；"
            + "编号写成 `brick-${state.version}-自己的名字`。",
    },
    {
        match: /kit\.pay：/, looks: "……kit.pay：……",
        help: "付东西的那一句写错了，冒号后面写着哪里不对。写法是 kit.pay(state, seat, { coins: 3 })：前两样是局面和座位，不是玩家；"
            + "资源的名字、个数和 kit.give 一样；付书要写明颜色（{ books: { law: 1 } }），铲子不能付。",
    },
    { match: /列能做的走法时报错/, looks: "第 N 步：列能做的走法时报错：……", help: "引擎来问“现在能做什么”的时候，你的 list 或者 choices 出错了。后面那句英文是浏览器报的。最常见：从没有的东西上取值（先看它有没有，再用）。" },
    {
        match: /做 .* 时报错/, looks: "第 N 步：座位 … 做 {…} 时报错：……",
        help: "打到这一步时你的代码出错了。花括号里是当时那一步：t 是 factionAction、名字是你的行动，错在这个行动的 apply；t 是 decide、id 里有你的决定的名字，错在这个决定的 apply；"
            + "别的（别人的行动、开局选派系、建造……）错在你的 afterMove：每一步之后引擎都来问一次，开局选东西的那几步也问。"
            + "最常见的三种：忘了 return { state, events }；从没有的东西上取值（拼错了名字，比如 state.players 写成 state.player）；付东西之前没看付不付得起（kit.pay 返回了 null）。",
    },
    {
        match: /步（.*）之后：/, looks: "第 N 步（{…}）之后：……",
        help: "这一步做完以后，局面对不上账了（冒号后面写着哪里不对，比如资源成了负数、建筑的数目对不上）。"
            + "给东西用 kit.give，付东西用 kit.pay，不要自己直接改 player.coins 这样的数；局面不能就地改，要造一份新的（{ ...state, … }）。",
    },
    { match: /游戏没结束，却没有人该行动/, looks: "第 N 步：游戏没结束，却没有人该行动", help: "你的代码把“轮到谁”弄丢了。不要改 state.turn、state.turnOrder、state.phase 这几样；返回的局面要从传进来的 state 接着改，不要自己从头造一个。" },
    { match: /开局报错/, looks: "……：开局报错：……", help: "这一局刚开始就出错了：多半是 setupDone 或者 roundStart 里的问题。后面那句英文是浏览器报的。" },
    { match: /都没摆出这个派系|这个派系没上场/, looks: "……都没摆出这个派系　/　这个派系没上场", help: "检查没能让拿来试的派系上场，不是你的代码的问题。再点一次“检查”；还是这样就在 QQ 群里说一声。" },
    { match: /没有登记/, looks: "派系 … 没有登记", help: "检查自己的问题，不是你的代码的问题。再点一次“检查”。" },
    { match: /^开局配对/, looks: "开局配对（2 人局，对手 …）……", help: "和别的派系一起开局时出的错，后面写着是哪一种，照那一种的解释看。" },
];

/**
 * “运行不了”“时报错”后面跟着的那句英文是浏览器报的。最常见的几句是什么意思。
 * 不同的浏览器措辞不一样（这里照 Chrome、Edge 的写，Safari、Firefox 的常见说法也认）
 */
export const BROWSER_HELP: readonly ProblemHelp[] = [
    { match: /Unexpected end of input|missing [)}\]] after|Unterminated|expected expression, got end/, looks: "Unexpected end of input", help: "括号或者引号没配对：少了结尾的 }、) 或者引号。对着模板数一数。" },
    { match: /Unexpected token|Invalid or unexpected token|Unexpected identifier|Unexpected string|Unexpected number|illegal character|expected expression/, looks: "Unexpected token …　/　Invalid or unexpected token", help: "多了或者少了一个符号。最常见：少了逗号、多了括号、用了中文的标点（逗号、引号、括号都要用英文的）。" },
    { match: /is not defined|Can't find variable/, looks: "xxx is not defined", help: "用了一个没有的名字：拼错了，或者忘了写 kit.、kit.engine.（给东西是 kit.give(…)，付东西是 kit.pay(…)，前面的 kit. 不能少）。" },
    { match: /Cannot read propert(y|ies) of null|null is not an object|is null/, looks: "Cannot read properties of null (reading 'xxx')", help: "从 null 上取东西。多半是 kit.pay 返回了 null（付不起）还接着用它的 .state：先在行动的 list 里用 kit.pay(…) === null 看付不付得起，付不起就 return null，不列这个行动。" },
    { match: /Cannot read propert(y|ies) of undefined|undefined is not an object|is undefined/, looks: "Cannot read properties of undefined (reading 'xxx')", help: "从一个没有的东西上取 xxx：点号前面那个名字写错了，或者它这时候还没有。先看有没有，再用；没有事要做的时候原样 return { state, events: [] }。" },
    { match: /is not a function/, looks: "xxx is not a function", help: "把不是函数的东西当函数用了：名字拼错了，或者少写了 kit.engine.。" },
    { match: /is not iterable/, looks: "xxx is not iterable", help: "把不是列表的东西当列表用了（for…of、[...x]）：多半是名字写错了，取到的是空的。" },
    { match: /Assignment to constant|invalid assignment to const|Attempted to assign to readonly/, looks: "Assignment to constant variable", help: "给 const 起的名字又赋了一次值：把那一处的 const 换成 let。" },
    { match: /Maximum call stack|too much recursion/, looks: "Maximum call stack size exceeded", help: "一个函数自己叫自己，停不下来。" },
    { match: /read only property|not extensible|Cannot add property|Cannot delete property/, looks: "Cannot assign to read only property …", help: "改了一个不让改的东西（多半是 kit 里的）。kit 只能用，不能改。" },
];

/** 一条报错是什么意思、怎么改。认不出来的返回 null。后面跟着浏览器那句英文的，把那句英文的意思也接上 */
export function problemHelp(problem: string): string | null {
    const base = PROBLEM_HELP.find((entry) => entry.match.test(problem))?.help ?? null;
    if (base === null) return null;
    const browser = BROWSER_HELP.find((entry) => entry.match.test(problem))?.help;
    return browser === undefined ? base : `${base} 这一条后面的英文是说：${browser}`;
}
