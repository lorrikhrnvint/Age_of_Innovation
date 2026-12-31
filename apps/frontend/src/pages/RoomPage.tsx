import { useEffect, useRef, useState } from "react";
import { Shell } from "../app/Shell.tsx";
import { requireName } from "../app/profile.ts";
import { useAccount } from "../app/account.ts";
import { href, navigate } from "../app/router.ts";
import { setTurnSound, useTurnSound } from "../app/turnSound.ts";
import { OnlinePlay } from "../aoi/OnlinePlay.tsx";
import {
    NO_SPECTATE_TEXT, SPECTATE_OFF_TEXT, addBot, clearError, closeWaitingRoom, isSpectating, joinRoom, leaveRoom, leaveRoomKeepOpen, recentSeats, rejoinRoom, removeBot, setBot, setSpectate, setWaitingSetup, startGame, tabSeat, useOnline,
    type BotKind, type BotSpeed, type BotStrength,
} from "../net.ts";
import { BOT_ACTIONS_PER_ROUND, diyBothFactionIds } from "@aoi/engine/aoi";
import { isCustomMapId, isRandomMapId } from "@aoi/community";
import { useCustomMaps } from "../aoi/customMaps.ts";
import { GameSetupForm, SETUP_MODES, SetupHelp } from "../ui/GameSetupForm.tsx";
import { communityPalacePicks, communityPicks, excludedPicks, factionShortage } from "../aoi/FactionRulesField.tsx";
import { isDefaultSetup, resetSetupPrefs, setSetupPrefs, useSetupPrefs } from "../ui/setupPrefs.ts";
import { formatCountdown, parseWaitingSetup, useNow, waitingModeLine, waitingSwitchTags } from "../ui/waitingSetup.ts";

/** 一个房间最多几个座位（和服务器 GameRoom.ts 的 MAX_PLAYERS 一样；旁观的人另算） */
const MAX_SEATS = 5;

/** 电脑走得多快：慢 / 中 / 快（服务器上每步停 1.5 / 0.8 / 0.2 秒） */
const BOT_SPEEDS: { id: BotSpeed; name: string; text: string }[] = [
    { id: "slow", name: "慢", text: "每步停 1.5 秒，看得清电脑走了什么" },
    { id: "normal", name: "中", text: "每步停 0.8 秒" },
    { id: "fast", name: "快", text: "每步停 0.2 秒，几个电脑连着走时不用等太久" },
];

/** 电脑的强度三档：开了"无视资源"才有用，每轮做满这么多个主行动就 pass */
const BOT_STRENGTHS: { id: BotStrength; name: string }[] = [
    { id: "low", name: "低" },
    { id: "mid", name: "中" },
    { id: "high", name: "高" },
];
/** 四种电脑（M9-3、M9-7、NN-Base）：鼠标停在按钮上看的说明 */
const RANDOM_BOT_TEXT = "随机电脑：开局初始工坊由 PlacementNet 神经网络自动摆放，其余从能走的里面按几条经验随便挑。可以开「无视资源」「无视航行轨 / 改造轨」让它更碍事";
const AI_BOT_TEXT = "AI 电脑：开局按 BP 模拟器的统计挑胜率高的组合、派系、板块，初始工坊由 PlacementNet 神经网络自动摆放；之后每一步把能走的都试一下，一直想到这个回合结束，挑对自己最有利的，按正常规则打（不能开那两个开关）";
const AI_PLUS_TEXT = "AI+：和 AI 电脑一样想（开局 BP 选组 + PlacementNet 自动摆初始工坊），只是“每样东西值几分”是让电脑自己和自己打了两万多局调出来的，比 AI 电脑强（2 人局平均多 18 分、4 人局多 13 分左右）";
const AI_NN_BASE_TEXT = "NN-Base（baseLambda = 1 原味基线）：回合行动与子决策 100% 由 @一千 的 AoI-Value 价值网络直接打分（不融合 AI+、不改编码特征），开局轮抽与初始工坊摆放由神经网络自主完成（无需房主代摆）；支持 2～5 人局（大/小地图均支持），非商用";
const AI_NN_EXP_TEXT = "NN-Exp（全图 Hex-GNN V2 · Gumbel-64 跨轮搜索）：在冻结 AoI-Value 底座上叠加 138 万参数 81 格全图图神经网络 + 4 人交叉注意力与跨轮次 Gumbel-64 MCTS；基础地图 2～4 人局支持全开关双轨接入（官方/自选派系走原生 G64，DIY 走近似 G64 + 专属动作 PK，船扩/拆城/民间派系走 TS 真实展开 + HexGNN-V2 批量估值）";
const AI_FAST_V14_TEXT = "fast-v14（外置双权重主力）：纯神经宏动作策略+价值网络 + MaxN-PUCT 树搜索（独立异步 WASM 子进程），支持 2～5 人与大/小地图；基础局强于 AI+、弱于 NN-Base 与 NN-Exp，官方扩展「过去与未来」大幅强于 AI+、略高于 NN-Base、弱于 NN-Exp；遇到船扩 / DIY / 民间派系自动回退 NN-Base";
const AI_VNEXT_V3_TEXT = "vnext-v3（正在优化中，暂未开放选择）：外置变长语义集合编码 Afterstate TD(λ) 价值集成实验性架构，正在优化推理耗时与表现";
/** 电脑的种类：随机电脑、AI+（M9-7）、NN-Base（AoI-Value 纯原味）、NN-Exp（全图 Hex-GNN）、fast-v14、vnext-v3（优化中） */
const BOT_KINDS: { id: BotKind; name: string; tag: string; text: string; disabled?: boolean; patch: { ai: boolean; plus?: boolean; nn?: boolean; nnBase?: boolean; nnExp?: boolean; fastV14?: boolean; vnextV3?: boolean } }[] = [
    { id: "random", name: "随机", tag: "随机走", text: RANDOM_BOT_TEXT, patch: { ai: false, plus: false, nn: false, nnBase: false, nnExp: false, fastV14: false, vnextV3: false } },
    { id: "plus", name: "AI+", tag: "AI+", text: AI_PLUS_TEXT, patch: { ai: true, plus: true, nn: false, nnBase: false, nnExp: false, fastV14: false, vnextV3: false } },
    { id: "nnBase", name: "NN-Base", tag: "NN-Base", text: AI_NN_BASE_TEXT, patch: { ai: true, plus: false, nn: false, nnBase: true, nnExp: false, fastV14: false, vnextV3: false } },
    { id: "nnExp", name: "NN-Exp", tag: "NN-Exp", text: AI_NN_EXP_TEXT, patch: { ai: true, plus: false, nn: false, nnBase: false, nnExp: true, fastV14: false, vnextV3: false } },
    { id: "fastV14", name: "fast-v14", tag: "fast-v14", text: AI_FAST_V14_TEXT, patch: { ai: true, plus: false, nn: false, nnBase: false, nnExp: false, fastV14: true, vnextV3: false } },
    { id: "vnextV3", name: "vnext-v3（优化中）", tag: "vnext-v3（优化中）", text: AI_VNEXT_V3_TEXT, disabled: true, patch: { ai: true, plus: false, nn: false, nnBase: false, nnExp: false, fastV14: false, vnextV3: true } },
];
const botKindOf = (p: { ai: boolean; plus: boolean; nn?: boolean; nnBase?: boolean; nnExp?: boolean; fastV14?: boolean; vnextV3?: boolean }): BotKind => (
    !p.ai ? "random" : p.vnextV3 ? "vnextV3" : p.fastV14 ? "fastV14" : p.nnExp ? "nnExp" : p.nnBase ? "nnBase" : p.nn ? "nn" : p.plus ? "plus" : "ai"
);

/** "AI玩家声明"按钮与弹窗：说明 NN-Base 与 NN-Exp 使用 @一千（黄色）的 AoI-Value 价值网络、非商用及适用范围 */
function AiDeclarationDialog() {
    const dialog = useRef<HTMLDialogElement>(null);
    return (
        <>
            <button type="button" className="ui-btn add-bot ai-declare-btn" onClick={() => dialog.current?.showModal()}>AI玩家声明</button>
            <dialog
                ref={dialog} className="site-dialog setup-help ai-declare-dialog" aria-labelledby="ai-declare-title"
                onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
            >
                <div className="setup-help-box">
                    <header>
                        <h2 id="ai-declare-title">AI玩家声明</h2>
                        <button type="button" className="ui-btn ui-btn-sm" onClick={() => dialog.current?.close()}>关闭</button>
                    </header>
                    <div className="setup-help-body">
                        <section>
                            <h3 className="ui-kicker">价值网络来源与致谢</h3>
                            <p>
                                房间内的 <strong>NN-Base</strong> 电脑玩家，核心盘面价值评估使用了{" "}
                                <strong className="ai-author-yellow">@一千</strong> 开源的{" "}
                                <strong>AoI-Value</strong> 价值网络（<a href="https://github.com/Kry4ta1/AoI-Value" target="_blank" rel="noreferrer">Kry4ta1/AoI-Value</a>），
                                第 1～6 轮的回合行动与回合内子决策<strong>100% 由 <code>AoI-Value</code> 价值网络直接打分</strong>；
                                开局轮抽与初始工坊摆放由本站神经网络模块（<code>DraftNet + PlacementNet</code>）自主完成，无需房主代摆。
                            </p>
                            <p>
                                升级后的 <strong>NN-Exp</strong>（全图 <code>HexGNN-V2 + Gumbel-64</code>）在<strong>完全冻结原版 <code>AoI-Value</code> 价值底座</strong>的前提下，
                                叠加了本站训练的 <strong>138 万参数 81 格全图多关系图神经网络 + 4 人交叉注意力</strong>（<code>HexGNN-V2</code>，同时输出全图 4 座终局分预测与 81 格空间落子先验）、
                                原子级解锁标记规划（<code>unlockPlans</code>）、跨轮次 <code>Gumbel-64</code> Max^n MCTS 搜索引擎，
                                以及扩展版轮抽与落位网络（<code>DraftNetExp + PlacementNetExp</code>，涵盖未来人开局摆法与时间旅行标记选格）。
                            </p>
                        </section>
                        <section>
                            <h3 className="ui-kicker">非商用许可声明</h3>
                            <p>
                                <code>AoI-Value</code> 的代码遵循 <strong>PolyForm Noncommercial 1.0.0</strong> 许可，模型权重与文档遵循{" "}
                                <strong>CC BY-NC 4.0</strong>（署名—非商业性使用）许可。本站接入的 <strong>NN-Base</strong> 与基于其底座扩展训练的{" "}
                                <strong>NN-Exp</strong> 均<strong>仅供非商用</strong>学习与牌友在线交流试玩，不得用于任何商业用途。
                            </p>
                        </section>
                        <section>
                            <h3 className="ui-kicker">适用对局范围与变体说明</h3>
                            <p>
                                <code>AoI-Value</code> 价值网络基于<strong>基础地图的官方基础 4 人局</strong>训练，<strong>NN-Base</strong>{" "}
                                <strong>支持 2～5 人局（基础地图与小地图均支持）</strong>。
                                在非 4 人局、小地图以及开启<strong>过去与未来扩展、DIY（洛瑞 / pyc）、民间派系</strong>等变体规则的对局中，<code>NN-Base</code> 仅对超出基础维度的变体特征做安全掩码投影，<strong>实际表现效果待观察</strong>。
                            </p>
                            <p>
                                <strong>NN-Exp</strong> 基于<strong>基础地图 + 官方强化包 + 《过去与未来》扩展 4 人标准轮抽局</strong>，
                                通过上万局 <code>Gumbel-128</code> 跨轮次自对弈与混合局面强化学习（120 万+ 81 格全图局面）训练而成：
                                在标准 4 人基础地图实测中，纯基础局领先 <code>NN-Base</code> 约 <strong>+17.4 VP</strong>（场均 180+ VP），
                                《过去与未来》扩展局领先约 <strong>+26.2 VP</strong>（胜率约 3.5 倍），并针对 6 个扩展派系、3 张扩展宫殿、全图几何卡位、解锁标记与时间旅行防罚分（终局罚分率降至 ~2%）进行了专项强化。
                                基础地图（<code>aoi-base</code>）2～4 人局已全量接入 C++20 <code>HexGNN-V2</code> 双轨引擎：
                                官方基础 / 强化包 / 《过去与未来》扩展 / 自选官方派系自动启用原生 <code>Gumbel-64</code>（2～3 人局自动空壳占位适配）；
                                开启 <code>DIY@洛瑞 / DIY@pyc / DIY 宫殿</code> 自动启用近似 <code>Gumbel-64</code> + DIY 专属动作 PK；
                                开启 <code>船扩 / 拆城与重建 / 民间派系 / 第二终局</code> 自动启用「TS 真实规则展开 + C++ <code>HexGNN-V2</code> 批量估值」（完整使用造船、拆城与民间能力）；
                                5 人局或小地图会自动平滑回退至兼容版 TS <code>NN-Exp</code>（变体及非 4 人局下的<strong>实际表现效果待观察</strong>）。
                            </p>
                        </section>
                        <section>
                            <h3 className="ui-kicker">外置双权重模型（fast-v14 & vnext-v3）</h3>
                            <p>
                                房间内同时接入了 <strong>fast-v14</strong>（纯神经宏动作策略+价值网络与 MaxN-PUCT 树搜索）与{" "}
                                <strong>vnext-v3</strong>（实验性新架构，变长语义集合编码 Afterstate TD(λ) 价值集成），来自开源仓库{" "}
                                <a href="https://github.com/vivi-shiki/age-of-innovation-ai" target="_blank" rel="noreferrer">vivi-shiki/age-of-innovation-ai</a>（MIT 许可），
                                通过独立零依赖 WASM 异步子进程接入（不阻塞主服事件循环，闲置 5 分钟自动释放内存，不修改本站规则引擎内核）。
                            </p>
                            <p>
                                标准 4 人基础地图同桌换座实测强度排名：<br />
                                • <strong>纯基础局</strong>：<code>随机电脑 &lt; AI+ &lt; fast-v14 &lt; NN-Base &lt; NN-Exp</code>（后四者同桌均分约 <code>112.7 &lt; 165.0 &lt; 178.7 &lt; 193.6 VP</code>）<br />
                                • <strong>官方扩展「过去与未来」</strong>：<code>随机电脑 &lt; AI+ &lt; NN-Base ≤ fast-v14 &lt; NN-Exp</code>（后四者同桌均分约 <code>110.3 &lt; 168.8 ≤ 172.6 &lt; 186.8 VP</code>）<br />
                                • <code>vnext-v3</code> 为实验性架构（实测强度介于 <code>AI+</code> 与 <code>NN-Base</code> 之间，当前正在优化推理耗时与表现，暂未开放选择）。外置权重原生支持 2～5 人基础与官方扩展局，遇到船扩、DIY 或民间派系时自动平滑回退到 <code>NN-Base</code>。
                            </p>
                        </section>
                    </div>
                </div>
            </dialog>
        </>
    );
}
const FREE_RESOURCES_TEXT ="无视资源：这个电脑做行动不用付金币、工具、能量、书（学者照付），所以每轮能做的事多得多；终局不算它剩余资源的分";
const FREE_TRACKS_TEXT = "无视航行轨 / 改造轨：这个电脑的这两条轨一直按推到头算：航行 3 级（够得着的范围、终局区域计分都按 3 级），每把铲子 1 个工具；它不用花行动去推轨道，建造时多半挑挨着别人建筑的格子。不是哪里都能建";
const strengthText = (id: BotStrength) => `强度${BOT_STRENGTHS.find((s) => s.id === id)!.name}：每轮做 ${BOT_ACTIONS_PER_ROUND[id]} 个主行动就 pass`;
/** "开局设置说明"里超时提醒那一组 */
const TIMEOUT_HELP = {
    title: "超时提醒",
    items: [
        {
            name: "超时提醒",
            text: "默认开启，提醒时间由房主设置（默认 3 分钟，可设 1～120 分钟）。对局中若当前轮到行动或决策的玩家超过该时间仍未操作，会在游戏页面显示超时提醒；房主可以在超时玩家的卡片上点击「AI 接替行动」，选择由随机电脑、AI+、NN-Base、NN-Exp 或 fast-v14 接替本次行动或持续接替（房主或该玩家本人可随时取消接替，玩家手动操作也会自动恢复控制）",
        },
    ],
};

/** "开局设置说明"里旁观那一组（M8-4） */
const SPECTATE_HELP = {
    title: "旁观",
    items: [
        {
            name: "允许旁观",
            text: "开着（默认）：登录了的人能在首页“正在进行中的对局”里看到这一局、进来看，打完以后也能看回放；旁观的人只能看，不能替谁走，最多 20 个。关掉：只有座位上的人和管理员能看。开局以后房主还能在桌面右上角改；关掉时正在看的人会被请出去",
        },
    ],
};

/**
 * #/room/房间码 这一页：
 *  - 已经在这个房间里：开局前是等人的房间，开局以后是整张桌面（OnlinePlay）
 *  - 还不在（朋友点开了分享的链接、刷新了页面……）：自动进去一次；进不去就显示原因和按钮
 *  - 坐不下（开局了、满了）：服务器让你旁观（M8-4），看到的是只读的桌面
 */
export function RoomPage({ code }: { code: string }) {
    const room = useOnline((s) => s.room);
    const meta = useOnline((s) => s.meta);
    const inRoom = room !== null && room.roomId === code;
    // 打开这一页时不在房间里（朋友点开了链接）才自动进去一次。
    // 本来就在房间里、刚点了"离开房间"的那一下（网址还没换回首页）不能又自动进去
    const autoJoin = useRef(!inRoom);
    useEffect(() => {
        if (inRoom) autoJoin.current = false;
    }, [inRoom]);

    if (inRoom && meta !== null && meta.phase !== "waiting") return <OnlinePlay />;
    return (
        <Shell>
            {inRoom ? (meta === null ? <p className="ui-notice">正在进入房间…</p> : <WaitingRoom />) : <JoinRoom code={code} auto={autoJoin} />}
        </Shell>
    );
}

/** 不在这个房间里：记得这个房间的座位就回去，不然用自己的名字加入 */
function JoinRoom({ code, auto }: { code: string; auto: { current: boolean } }) {
    const joining = useOnline((s) => s.joining);
    const error = useOnline((s) => s.error);
    const room = useOnline((s) => s.room);
    const account = useAccount((s) => s.account);
    // 这个标签页刚才就在这个房间里（刷新了页面；旁观的也算）：照原样回去。不然看浏览器里记着的座位
    const here = tabSeat();
    const saved = here?.code === code ? here : recentSeats().find((s) => s.code === code);

    const enter = () => {
        // 浏览器里记着以前的座位令牌：凭它回去（没登录也行）；登录着的话服务器先看账户
        if (saved) void rejoinRoom(saved);
        // 没登录先弹登录框（M8-3 起联机要登录）。等登录的这会儿已经进了这个房间（比如别处点了"回到房间"）就不用再进
        else requireName((n) => { if (useOnline.getState().room?.roomId !== code) void joinRoom(code, n); });
    };

    // 打开这一页时自动试一次。已经在别的房间里就不自动换，让人自己点
    useEffect(() => {
        if (!auto.current || joining || room !== null) return;
        auto.current = false;
        enter();
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <section className="ui-panel ui-pad join-card">
            <span className="ui-kicker">房间</span>
            <h1 className="room-code">{code}</h1>
            {joining ? (
                <p className="muted">正在进入房间…</p>
            ) : (
                <>
                    {error && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}
                    {room !== null && <p className="muted">你现在在房间 {room.roomId} 里。进这个房间会离开那一个。</p>}
                    <div className="join-actions">
                        <button
                            type="button" className="ui-btn ui-btn-primary ui-btn-lg"
                            onClick={() => { if (room !== null) leaveRoom(); clearError(); enter(); }}
                        >
                            {saved && !saved.spectate && account === null ? `回到房间（${saved.nickname}）` : account !== null ? `以「${account.nickname}」进入` : "登录后进入"}
                        </button>
                        {/* 进不去（没人在打、没开旁观……）：开了局的可以看回放，能不能看由服务器定 */}
                        {error && error !== NO_SPECTATE_TEXT && error !== SPECTATE_OFF_TEXT && account !== null && <a className="ui-btn ui-btn-lg" href={href({ name: "replay", code })}>看回放</a>}
                        <a className="ui-btn ui-btn-lg" href={href({ name: "home" })}>回首页</a>
                    </div>
                </>
            )}
        </section>
    );
}

/** 开局前：等人的房间。左边座位和邀请，右边房主选开局设置 */
function WaitingRoom() {
    const room = useOnline((s) => s.room)!;
    const meta = useOnline((s) => s.meta)!;
    const error = useOnline((s) => s.error);
    const reconnecting = useOnline((s) => s.reconnecting);
    // 地图、开局方式、派系规则、电脑速度、人数、允许旁观、超时提醒：上次选的（记在浏览器里，见 ui/setupPrefs.ts）
    const prefs = useSetupPrefs();
    const customMaps = useCustomMaps((s) => s.entries);
    const turnSound = useTurnSound((s) => s.on);
    const { playerCount, mode, reverse, customSetup, rules, botSpeed, mapId, randomRiverMode, randomPresetId, randomSeed, allowSpectate, timeoutReminder, timeoutMinutes } = prefs;
    const mapDisplayName = isCustomMapId(mapId)
        ? customMaps.find((m) => m.id === mapId)?.record.name
        : mapId === "random-base"
            ? "随机大地图"
            : mapId === "random-small"
                ? "随机小地图"
                : undefined;
    const [copied, setCopied] = useState<string | null>(null);
    const [leavingBusy, setLeavingBusy] = useState(false);
    const now = useNow(Boolean(meta.expiresAt));
    const countdown = formatCountdown(meta.expiresAt, now);

    const seats = Object.entries(meta.players).sort(([, a], [, b]) => a.seat - b.seat);
    const isHost = meta.hostSessionId === room.sessionId;
    const watching = isSpectating(room, meta);
    const spectators = Object.values(meta.spectators ?? {}).map((s) => s.nickname);
    const botCount = seats.filter(([, p]) => p.bot).length;
    const targetPlayers = Math.min(MAX_SEATS, Math.max(2, seats.length, playerCount));
    const seatCap = isHost ? targetPlayers : Math.min(MAX_SEATS, Math.max(2, seats.length, meta.maxPlayers || MAX_SEATS));
    const excluded = excludedPicks(rules);
    const community = communityPicks(rules);
    const diyPalaces = communityPalacePicks(rules);
    const diyPicksPayload = rules.diyBalance && rules.diyPyc
        ? Object.fromEntries(diyBothFactionIds().filter((id) => rules.diyPicks[id] === "luorui").map((id) => [id, "luorui" as const]))
        : {};
    const diyPicksKey = JSON.stringify(diyPicksPayload);
    const excludedKey = excluded.join(",");
    const communityKey = community.join(",");
    const diyPalacesKey = diyPalaces.join(",");
    const guestSetup = parseWaitingSetup(meta.setupSummary);

    // 允许旁观（M8-4）：房主在开局设置里选的（记在浏览器里），房间里的跟着它走，等人的时候大家就看得到
    useEffect(() => {
        if (isHost && meta.phase === "waiting" && meta.allowSpectate !== allowSpectate) void setSpectate(allowSpectate);
    }, [isHost, meta.phase, meta.allowSpectate, allowSpectate]);
    const isHotRoom = (meta.hotSourceCode ?? "") !== "";
    // 人数与完整开局设置：实时同步给服务器（不覆盖 openRoom 状态，默认不开放，点「开放房间等待玩家加入」后才开放；热局房锁定配置不同步）
    useEffect(() => {
        if (!isHost || meta.phase !== "waiting" || isHotRoom) return;
        void setWaitingSetup({
            maxPlayers: targetPlayers,
            mapId,
            ...(mapDisplayName ? { mapName: mapDisplayName } : {}),
            ...(isRandomMapId(mapId) ? {
                randomRiverMode,
                ...(randomRiverMode === "preset" && randomPresetId ? { randomPresetId } : {}),
                ...(randomSeed.trim() ? { randomSeed: randomSeed.trim() } : {}),
            } : {}),
            setupMode: mode,
            reverse: mode !== "sets" && reverse,
            ships: !rules.rebuild && rules.ships,
            secondFinalScore: (rules.ships || rules.rebuild) && rules.secondFinalScore,
            rebuild: rules.rebuild,
            customSetup,
            expansion: rules.expansion || rules.ships || rules.rebuild,
            diyBalance: rules.diyBalance,
            diyPyc: rules.diyPyc,
            diyPicks: diyPicksPayload,
            botSpeed,
            communityFactions: community,
            communityPalaces: diyPalaces,
            excludedFactions: excluded,
            allowSpectate,
            excludedCount: excluded.length,
            communityCount: community.length,
            diyPalacesCount: diyPalaces.length,
            timeoutReminder,
            timeoutMinutes,
        });
    }, [
        isHost, meta.phase, targetPlayers, mapId, mapDisplayName, randomRiverMode, randomPresetId, randomSeed, mode, reverse, customSetup, botSpeed, allowSpectate, timeoutReminder, timeoutMinutes,
        rules.ships, rules.secondFinalScore, rules.expansion, rules.diyBalance, rules.diyPyc,
        diyPicksKey, excludedKey, communityKey, diyPalacesKey,
    ]);   // eslint-disable-line react-hooks/exhaustive-deps
    // 自选官方派系去掉太多时，剩下的不够摆：不让开始（服务器也会挡，GameRoom.ts 的 too-few-factions）
    const shortage = factionShortage(rules, Math.max(2, seats.length), SETUP_MODES[mode]);
    const link = `${location.origin}${location.pathname}${href({ name: "room", code: room.roomId })}`;

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(`来玩大创造时代：${link}`);
            setCopied("已复制，发给朋友吧");
        } catch {
            setCopied("浏览器不让复制，请手动复制上面的链接");
        }
    };
    const confirmCloseRoom = async () => {
        setLeavingBusy(true);
        const ok = await closeWaitingRoom();
        setLeavingBusy(false);
        if (ok) navigate({ name: "home" });
    };
    const confirmLeaveOpen = async () => {
        setLeavingBusy(true);
        const ok = await leaveRoomKeepOpen();
        setLeavingBusy(false);
        if (ok) navigate({ name: "home" });
    };
    const confirmGuestExit = () => {
        leaveRoom();
        navigate({ name: "home" });
    };

    return (
        <div className="waitroom">
            <section className="ui-panel ui-pad waitroom-left">
                <div className="waitroom-head-row">
                    <div>
                        <span className="ui-kicker">房间</span>
                        <h1 className="room-code">{room.roomId}</h1>
                    </div>
                    {countdown && (
                        <div className="waitroom-countdown" title="房间开启后 1 周内若未凑满人数开始游戏，将自动超时弃局">
                            <span className="ui-kicker">超时弃局倒计时</span>
                            <strong className="num">{countdown}</strong>
                        </div>
                    )}
                </div>
                <div className="invite">
                    <input className="field-input" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="邀请链接" />
                    <button type="button" className="ui-btn" onClick={() => void copy()}>复制邀请</button>
                    <p className="muted">{copied ?? "朋友点开链接、登录了就能进来；也可以在首页输入房间码。人数凑满后自动开始游戏。"}</p>
                </div>

                    <h2 className="ui-kicker seats-title">座位 {seats.length} / {seatCap}</h2>
                    <ol className="seats">
                        {Array.from({ length: seatCap }, (_, i) => {
                        const entry = seats[i];
                        if (entry === undefined) return <li key={i} className="seat seat-empty"><i>{i + 1}</i>等待加入…</li>;
                        const [id, p] = entry;
                        return (
                            <li key={id} className={p.connected ? "seat" : "seat seat-offline"}>
                                <div className="seat-head">
                                    <i className="seat-num">{i + 1}</i>
                                    <b>{p.nickname}</b>
                                    {/* 电脑的种类（M9-3、M9-7）：非房主直接看到类型与开关标签 */}
                                    {p.bot && !isHost && (() => {
                                        const kindId = botKindOf(p);
                                        const kind = BOT_KINDS.find((k) => k.id === kindId);
                                        return <span className="ui-tag" title={kind?.text ?? (kindId === "ai" ? AI_BOT_TEXT : AI_NN_BASE_TEXT)}>{kind?.tag ?? (kindId === "ai" ? "AI" : "NN-Base")}</span>;
                                    })()}
                                    {p.bot && !isHost && p.freeResources && <span className="ui-tag" title={`${FREE_RESOURCES_TEXT}。${strengthText(p.strength as BotStrength)}`}>无视资源 · 强度{BOT_STRENGTHS.find((s) => s.id === p.strength)?.name ?? "中"}</span>}
                                    {p.bot && !isHost && p.freeTracks && <span className="ui-tag" title={FREE_TRACKS_TEXT}>无视航行轨 / 改造轨</span>}
                                    {id === meta.hostSessionId && <span className="ui-tag ui-tag-gold">房主</span>}
                                    {id === room.sessionId && <span className="ui-tag ui-tag-accent">你</span>}
                                    {!p.connected && <span className="ui-tag">离线</span>}
                                    {p.bot && isHost && (
                                        <button type="button" className="ui-btn ui-btn-quiet seat-remove" onClick={() => void removeBot(p.seat)} title={`把${p.nickname}移走`}>移走</button>
                                    )}
                                </div>
                                {/* 房主可切换电脑类型与随机电脑的开关/强度 */}
                                {p.bot && isHost && (
                                    <div className="seat-bot-controls">
                                        <span className="ui-seg bot-kind" role="radiogroup" aria-label={`${p.nickname}是哪种电脑`}>
                                            {BOT_KINDS.map((k) => {
                                                const on = botKindOf(p) === k.id;
                                                return (
                                                    <button key={k.id} type="button" role="radio" aria-checked={on} className={on ? "on" : undefined}
                                                        disabled={k.disabled && !on}
                                                        title={k.text}
                                                        onClick={() => { if (!k.disabled) void setBot(p.seat, k.patch); }}>{k.name}</button>
                                                );
                                            })}
                                        </span>
                                        {!p.ai && (
                                            <span className="bot-switches">
                                                <label className="bot-switch" title={FREE_RESOURCES_TEXT}>
                                                    <input type="checkbox" role="switch" checked={p.freeResources} onChange={(e) => void setBot(p.seat, { freeResources: e.target.checked })} />
                                                    <span className="bot-switch-track" aria-hidden />
                                                    无视资源
                                                </label>
                                                <label className="bot-switch" title={FREE_TRACKS_TEXT}>
                                                    <input type="checkbox" role="switch" checked={p.freeTracks} onChange={(e) => void setBot(p.seat, { freeTracks: e.target.checked })} />
                                                    <span className="bot-switch-track" aria-hidden />
                                                    无视航行轨 / 改造轨
                                                </label>
                                                {p.freeResources && (
                                                    <span className="ui-seg bot-strength" role="radiogroup" aria-label={`${p.nickname}的强度`}>
                                                        {BOT_STRENGTHS.map((s) => (
                                                            <button
                                                                key={s.id} type="button" role="radio" aria-checked={p.strength === s.id}
                                                                className={p.strength === s.id ? "on" : undefined} title={strengthText(s.id)}
                                                                onClick={() => void setBot(p.seat, { strength: s.id })}
                                                            >
                                                                {s.name}
                                                            </button>
                                                        ))}
                                                    </span>
                                                )}
                                            </span>
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ol>
                <div className="add-bots">
                    {isHost && seats.length < seatCap && (
                        <>
                            <button type="button" className="ui-btn add-bot"
                                title={RANDOM_BOT_TEXT} onClick={() => void addBot("random")}>＋ 随机电脑</button>
                            <button type="button" className="ui-btn add-bot"
                                title={AI_PLUS_TEXT} onClick={() => void addBot("plus")}>＋ AI+</button>
                            <button type="button" className="ui-btn add-bot"
                                title={AI_NN_BASE_TEXT} onClick={() => void addBot("nnBase")}>＋ NN-Base</button>
                            <button type="button" className="ui-btn add-bot"
                                title={AI_NN_EXP_TEXT} onClick={() => void addBot("nnExp")}>＋ NN-Exp</button>
                            <button type="button" className="ui-btn add-bot"
                                title={AI_FAST_V14_TEXT} onClick={() => void addBot("fastV14")}>＋ fast-v14</button>
                            <button type="button" className="ui-btn add-bot" disabled
                                title={AI_VNEXT_V3_TEXT}>＋ vnext-v3（优化中）</button>
                        </>
                    )}
                    <AiDeclarationDialog />
                </div>
                {spectators.length > 0 && (
                    <p className="waitroom-spectators">
                        <span className="ui-kicker">旁观</span>
                        <span>{spectators.length} 人在看：{spectators.join("、")}</span>
                    </p>
                )}
                <p className="muted waitroom-note">
                    {watching ? (
                        "你在旁观：座位满了（或者你点的是“旁观”）。只能看，不能操作。"
                    ) : (
                        <>
                            基础局强度：随机电脑 &lt; AI+ &lt; fast-v14 &lt; NN-Base &lt; NN-Exp
                            <br />
                            扩展局强度：随机电脑 &lt; AI+ &lt; NN-Base ≤ fast-v14 &lt; NN-Exp
                            <br />
                            注：vnext-v3 为实验性架构（正在优化中，暂未开放选择）
                        </>
                    )}
                </p>
                {!watching && (
                    <div className="waitroom-sound">
                        <label className="bot-switch" title="开启后，对局中每当轮到你操作或做决定时，浏览器会发出提示音（切到别的标签页也能听见；对局顶栏里也能随时开关）">
                            <input type="checkbox" role="switch" checked={turnSound} onChange={(e) => setTurnSound(e.target.checked)} />
                            <span className="bot-switch-track" aria-hidden />
                            轮到自己时提示音
                        </label>
                    </div>
                )}
            </section>

            <section className="ui-panel ui-pad waitroom-right">
                {reconnecting && <p className="ui-notice" role="status">连接断了，正在重连…</p>}
                {error && <p className="ui-notice ui-notice-error" role="alert">{error}<button type="button" onClick={clearError} aria-label="关闭提示">×</button></p>}
                {isHost ? (
                    <>
                        {isHotRoom ? (
                            <>
                                <div className="panel-heading-row">
                                    <h2 className="panel-heading">热局重放 · #{meta.hotSourceCode}</h2>
                                </div>
                                <p className="ui-notice" role="status">
                                    <span>
                                        已锁定为热局 <b>#{meta.hotSourceCode}</b> 的开局设置、先后手与 BP 搭配。凑齐 <b>{meta.maxPlayers}</b> 人后即可开始（支持邀请好友或添加 AI 补位），开局直接进入初始工坊阶段，完局自动更新热局最高分。
                                    </span>
                                </p>
                                {guestSetup && (
                                    <div className="waitroom-guest-setup">
                                        <p className="waitroom-guest-meta">
                                            <span>目标人数：{guestSetup.maxPlayers} 人</span>
                                            <span>{waitingModeLine(guestSetup)}</span>
                                            <span>超时提醒：{guestSetup.timeoutReminder ? `${guestSetup.timeoutMinutes} 分钟` : "关"}</span>
                                            <span>{meta.openRoom ? "开放房间" : "仅邀请加入"}</span>
                                        </p>
                                        <div className="waitroom-tags">
                                            {waitingSwitchTags(guestSetup).map((tag) => (
                                                <span key={tag.key} className={`waitroom-tag is-${tag.group}`} title={tag.title}>{tag.label}</span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </>
                        ) : (
                            <>
                                <div className="panel-heading-row">
                                    <h2 className="panel-heading">开局设置</h2>
                                    <SetupHelp playerCount extra={[TIMEOUT_HELP, SPECTATE_HELP, { title: "电脑速度", note: "房间里有电脑时才有这一组", items: BOT_SPEEDS }]} />
                                </div>
                                <GameSetupForm
                                    playerCount={targetPlayers} minPlayerCount={Math.max(2, seats.length)} onPlayerCount={(v) => setSetupPrefs({ playerCount: v })}
                                    mapId={mapId} onMap={(v) => setSetupPrefs({ mapId: v })}
                                    randomRiverMode={randomRiverMode} onRandomRiverMode={(v) => setSetupPrefs({ randomRiverMode: v })}
                                    randomPresetId={randomPresetId} onRandomPresetId={(v) => setSetupPrefs({ randomPresetId: v })}
                                    randomSeed={randomSeed} onRandomSeed={(v) => setSetupPrefs({ randomSeed: v })}
                                    mode={mode} onMode={(v) => setSetupPrefs({ mode: v })}
                                    reverse={reverse} onReverse={(v) => setSetupPrefs({ reverse: v })}
                                    customSetup={customSetup} onCustomSetup={(v) => setSetupPrefs({ customSetup: v })}
                                    rules={rules} onRules={(v) => setSetupPrefs({ rules: v })}
                                    shortage={shortage}
                                    timeoutReminder={timeoutReminder} onTimeoutReminder={(v) => setSetupPrefs({ timeoutReminder: v })}
                                    timeoutMinutes={timeoutMinutes} onTimeoutMinutes={(v) => setSetupPrefs({ timeoutMinutes: v })}
                                    allowSpectate={allowSpectate} onAllowSpectate={(v) => setSetupPrefs({ allowSpectate: v })}
                                    onReset={resetSetupPrefs} isDefault={isDefaultSetup(prefs, ["playerCount", "mapId", "randomRiverMode", "randomPresetId", "randomSeed", "mode", "reverse", "customSetup", "rules", "botSpeed", "allowSpectate", "timeoutReminder", "timeoutMinutes"])}
                                />
                            </>
                        )}
                        {botCount > 0 && (
                            <section className="bot-speed">
                                <h3 className="ui-kicker">电脑速度</h3>
                                <div className="ui-seg" role="radiogroup" aria-label="电脑速度">
                                    {BOT_SPEEDS.map((s) => (
                                        <button key={s.id} type="button" role="radio" aria-checked={botSpeed === s.id} className={botSpeed === s.id ? "on" : undefined} title={s.text} onClick={() => setSetupPrefs({ botSpeed: s.id })}>
                                            {s.name}
                                        </button>
                                    ))}
                                </div>
                            </section>
                        )}
                        <div className="waitroom-actions">
                            <button
                                type="button" className="ui-btn ui-btn-primary ui-btn-lg start-btn"
                                disabled={isHotRoom ? seats.length !== meta.maxPlayers : (seats.length < 2 || shortage !== null)}
                                onClick={() => void startGame(
                                    mode, rules, reverse, botSpeed, mapId, community, excluded, allowSpectate, diyPalaces, timeoutReminder, timeoutMinutes, customSetup,
                                    isRandomMapId(mapId) ? {
                                        riverMode: randomRiverMode,
                                        ...(randomRiverMode === "preset" && randomPresetId ? { presetId: randomPresetId } : {}),
                                        ...(randomSeed.trim() ? { seed: randomSeed.trim() } : {}),
                                    } : undefined,
                                )}
                            >
                                {isHotRoom
                                    ? (seats.length !== meta.maxPlayers
                                        ? `还差 ${Math.max(0, meta.maxPlayers - seats.length)} 人才能开始（需要 ${meta.maxPlayers} 人）`
                                        : `开始热局（${seats.length} 人${botCount > 0 ? `，其中 ${botCount} 个电脑` : ""}）`)
                                    : seats.length < 2 ? "至少 2 个座位才能开始（可以加电脑）"
                                    : shortage !== null ? `派系不够：要 ${shortage.need} 个，随机池里只有 ${shortage.have} 个`
                                    : `开始游戏（${seats.length} 人${botCount > 0 ? `，其中 ${botCount} 个电脑` : ""}）`}
                            </button>
                            <button
                                type="button"
                                className="ui-btn ui-btn-primary ui-btn-lg waitroom-open-btn"
                                disabled={leavingBusy}
                                title={`保持房间开放并保留你的座位，可继续创建新房间（最多同时作为房主开启 2 间）；凑满 ${targetPlayers} 人自动开局，1 周内未满自动超时弃局`}
                                onClick={() => void confirmLeaveOpen()}
                            >
                                开放房间等待玩家加入
                            </button>
                            <button
                                type="button"
                                className="ui-btn ui-btn-lg leave-dialog-danger waitroom-close-btn"
                                disabled={leavingBusy}
                                title="关闭当前等待房间并记为主动弃局，同时释放房主开房名额"
                                onClick={() => void confirmCloseRoom()}
                            >
                                关闭房间
                            </button>
                        </div>
                    </>
                ) : (
                    <div className="waitroom-guest">
                        <i className="loading-dot" aria-hidden />
                        <h2>
                            {isHotRoom
                                ? (watching ? `旁观热局 #${meta.hotSourceCode}，等待开局…` : `热局重放 · #${meta.hotSourceCode}`)
                                : (watching ? "旁观中，等房主开始…" : "等房主开始…")}
                        </h2>
                        <p className="muted">
                            {isHotRoom
                                ? `本房间已锁定原热局的开局设置、先后手与 BP 搭配，凑齐 ${meta.maxPlayers} 人后直接进入初始工坊阶段${watching ? "（旁观模式只能查看）" : ""}。`
                                : `开局方式和派系规则由房主选。人数凑满或房主点击开始后，这里会自动换成游戏桌面${watching ? "（只能看）" : ""}。`}
                        </p>
                        {guestSetup && (
                            <div className="waitroom-guest-setup">
                                <p className="waitroom-guest-meta">
                                    <span>目标人数：{guestSetup.maxPlayers} 人</span>
                                    <span>{waitingModeLine(guestSetup)}</span>
                                    <span>超时提醒：{guestSetup.timeoutReminder ? `${guestSetup.timeoutMinutes} 分钟` : "关"}</span>
                                    <span>{meta.openRoom ? "开放房间" : "仅邀请加入"}</span>
                                </p>
                                <div className="waitroom-tags">
                                    {waitingSwitchTags(guestSetup).map((tag) => (
                                        <span key={tag.key} className={`waitroom-tag is-${tag.group}`} title={tag.title}>{tag.label}</span>
                                    ))}
                                </div>
                            </div>
                        )}
                        {watching ? (
                            <button type="button" className="ui-btn ui-btn-lg waitroom-leave-btn" onClick={confirmGuestExit}>
                                离开旁观
                            </button>
                        ) : (
                            <div className="waitroom-guest-actions">
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-primary ui-btn-lg"
                                    disabled={leavingBusy}
                                    title={`保留当前座位返回首页或加入其他房间，凑满 ${seatCap} 人时自动开局`}
                                    onClick={() => void confirmLeaveOpen()}
                                >
                                    保留座位等待开局
                                </button>
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-lg leave-dialog-danger"
                                    disabled={leavingBusy}
                                    onClick={confirmGuestExit}
                                >
                                    退出并让出座位
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </section>
        </div>
    );
}
