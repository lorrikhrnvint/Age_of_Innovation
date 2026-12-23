import { useEffect, useRef, useState } from "react";
import { Shell } from "../app/Shell.tsx";
import { requireName } from "../app/profile.ts";
import { useAccount } from "../app/account.ts";
import { href, navigate } from "../app/router.ts";
import { setTurnSound, useTurnSound } from "../app/turnSound.ts";
import { OnlinePlay } from "../aoi/OnlinePlay.tsx";
import {
    NO_SPECTATE_TEXT, SPECTATE_OFF_TEXT, addBot, clearError, isSpectating, joinRoom, leaveRoom, recentSeats, rejoinRoom, removeBot, setBot, setSpectate, startGame, tabSeat, useOnline,
    type BotKind, type BotSpeed, type BotStrength,
} from "../net.ts";
import { BOT_ACTIONS_PER_ROUND } from "@aoi/engine/aoi";
import { GameSetupForm, SETUP_MODES, SetupHelp } from "../ui/GameSetupForm.tsx";
import { communityPicks, excludedPicks, factionShortage } from "../aoi/FactionRulesField.tsx";
import { isDefaultSetup, resetSetupPrefs, setSetupPrefs, useSetupPrefs } from "../ui/setupPrefs.ts";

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
/** 五种电脑（M9-3、M9-7、NN、NN-Base）：鼠标停在按钮上看的说明 */
const RANDOM_BOT_TEXT = "随机电脑：从能走的里面按几条经验随便挑。可以开「无视资源」「无视航行轨 / 改造轨」让它更碍事";
const AI_BOT_TEXT = "AI 电脑：开局按 BP 模拟器的统计挑胜率高的组合、派系、板块；之后每一步把能走的都试一下，一直想到这个回合结束，挑对自己最有利的，按正常规则打（不能开那两个开关）";
const AI_PLUS_TEXT = "AI+：和 AI 电脑一样想，只是“每样东西值几分”是让电脑自己和自己打了两万多局调出来的，比 AI 电脑强（2 人局平均多 18 分、4 人局多 13 分左右）";
const AI_NN_TEXT = "NN（融合版）：使用 @一千 的 AoI-Value 价值网络与 AI+ 加权融合评估，开局轮抽与初始工坊摆放均由神经网络自主完成（无需房主代摆）；仅支持基础地图的 4 人局，非商用";
const AI_NN_BASE_TEXT = "NN-Base（baseLambda = 1 原味基线）：回合行动与子决策 100% 由 @一千 的 AoI-Value 价值网络直接打分（不融合 AI+、不改编码特征），开局轮抽与初始工坊摆放同样由神经网络自主完成；仅支持基础地图的 4 人局，非商用";
/** 电脑的种类：随机电脑、AI 电脑、AI+（M9-7）、NN（AoI-Value 融合）、NN-Base（AoI-Value 纯原味） */
const BOT_KINDS: { id: BotKind; name: string; tag: string; text: string; patch: { ai: boolean; plus?: boolean; nn?: boolean; nnBase?: boolean } }[] = [
    { id: "random", name: "随机", tag: "随机走", text: RANDOM_BOT_TEXT, patch: { ai: false, plus: false, nn: false, nnBase: false } },
    { id: "ai", name: "AI", tag: "AI", text: AI_BOT_TEXT, patch: { ai: true, plus: false, nn: false, nnBase: false } },
    { id: "plus", name: "AI+", tag: "AI+", text: AI_PLUS_TEXT, patch: { ai: true, plus: true, nn: false, nnBase: false } },
    { id: "nn", name: "NN", tag: "NN", text: AI_NN_TEXT, patch: { ai: true, plus: false, nn: true, nnBase: false } },
    { id: "nnBase", name: "NN-Base", tag: "NN-Base", text: AI_NN_BASE_TEXT, patch: { ai: true, plus: false, nn: false, nnBase: true } },
];
const botKindOf = (p: { ai: boolean; plus: boolean; nn?: boolean; nnBase?: boolean }): BotKind => (
    !p.ai ? "random" : p.nnBase ? "nnBase" : p.nn ? "nn" : p.plus ? "plus" : "ai"
);

/** "AI玩家声明"按钮与弹窗：说明 NN 与 NN-Base 使用 @一千（黄色）的 AoI-Value 价值网络、两者差异、非商用及适用范围 */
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
                                房间内的 <strong>NN</strong> 与 <strong>NN-Base</strong> 电脑玩家，核心盘面价值评估均使用了{" "}
                                <strong className="ai-author-yellow">@一千</strong> 开源的{" "}
                                <strong>AoI-Value</strong> 价值网络（<a href="https://github.com/Kry4ta1/AoI-Value" target="_blank" rel="noreferrer">Kry4ta1/AoI-Value</a>），
                                开局轮抽与初始工坊摆放统一由本站神经网络模块（<code>DraftNet + PlacementNet</code>）自主完成，无需房主代摆。
                            </p>
                        </section>
                        <section>
                            <h3 className="ui-kicker">NN 与 NN-Base 的区别说明</h3>
                            <p>
                                <strong>NN（融合版）</strong>：将 <code>AoI-Value</code> 的终局预测分与本站 <code>AI+</code> 评估器按轮次动态加权融合，并带对手相对优势牵制与收官资源折算，兼顾宏观终局大局观与回合内战术算力。
                            </p>
                            <p>
                                <strong>NN-Base（原味基线版，<code>baseLambda = 1</code>）</strong>：第 1～6 轮的回合行动与回合内子决策{" "}
                                <strong>100% 原汁原味使用 <code>AoI-Value</code> 原始价值网络直接打分</strong>（不融合 <code>AI+</code>、不做特征修正与候选截断），用于直观观察和对比原始价值网络的走棋风格与盘面判断。
                            </p>
                        </section>
                        <section>
                            <h3 className="ui-kicker">非商用许可声明</h3>
                            <p>
                                <code>AoI-Value</code> 的代码遵循 <strong>PolyForm Noncommercial 1.0.0</strong> 许可，模型权重与文档遵循{" "}
                                <strong>CC BY-NC 4.0</strong>（署名—非商业性使用）许可。本站接入与提供的 AI 玩家<strong>仅供非商用</strong>学习与牌友在线交流试玩，不得用于任何商业用途。
                            </p>
                        </section>
                        <section>
                            <h3 className="ui-kicker">适用对局范围与变体说明</h3>
                            <p>
                                <code>AoI-Value</code> 价值网络基于<strong>基础地图的官方基础 4 人局</strong>训练，因此 <strong>NN</strong> 与 <strong>NN-Base</strong>{" "}
                                <strong>仅适用基础 4 人局</strong>（非 4 人局及小地图禁止加入或使用）。
                                在开启<strong>过去与未来扩展、DIY（洛瑞 / pyc）、民间派系</strong>等变体规则的 4 人局中，<code>NN</code> 采用与 <code>AI+</code> 加权融合兼容运行，<code>NN-Base</code> 则仅对超出基础维度的变体特征做安全掩码投影，<strong>扩展等变体下的实际表现效果待观察</strong>。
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
/** "开局设置说明"里旁观那一组（M8-4） */
const SPECTATE_HELP = {
    title: "旁观",
    items: [{
        name: "允许旁观",
        text: "开着（默认）：登录了的人能在首页“正在进行的对局”里看到这一局、进来看，打完以后也能看回放；旁观的人只能看，不能替谁走，最多 20 个。关掉：只有座位上的人和管理员能看。开局以后房主还能在桌面右上角改；关掉时正在看的人会被请出去",
    }],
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
    // 地图、开局方式、派系规则、电脑速度：上次选的（记在浏览器里，见 ui/setupPrefs.ts）
    const prefs = useSetupPrefs();
    const turnSound = useTurnSound((s) => s.on);
    const { mode, reverse, rules, botSpeed, mapId } = prefs;
    const [copied, setCopied] = useState<string | null>(null);

    const seats = Object.entries(meta.players).sort(([, a], [, b]) => a.seat - b.seat);
    const isHost = meta.hostSessionId === room.sessionId;
    const watching = isSpectating(room, meta);
    const spectators = Object.values(meta.spectators ?? {}).map((s) => s.nickname);
    const botCount = seats.filter(([, p]) => p.bot).length;
    const hasNn = seats.some(([, p]) => p.bot && (p.nn || p.nnBase));
    const smallMap = mapId !== "aoi-base";
    // NN / NN-Base 仅支持基础地图的 4 人局：小地图或人数不为 4 时禁止开局，也禁止在小地图/超 4 人时加入或切换为 NN / NN-Base
    const nnBlockedReason = smallMap
        ? "小地图不支持 NN / NN-Base 电脑，请先在右侧将地图切换为「基础地图」"
        : seats.length > 4
        ? "5 人局不支持 NN / NN-Base 电脑（仅限基础地图 4 人局）"
        : null;
    const addNnDisabledReason = smallMap
        ? "小地图不支持加入 NN / NN-Base 电脑，请先在右侧将地图切换为「基础地图」"
        : seats.length >= 4
        ? "NN / NN-Base 电脑仅支持 4 人局，当前已满 4 个座位，不能再加第 5 人"
        : null;
    const addOtherDisabledByNn = hasNn && seats.length >= 4
        ? "房间内有 NN / NN-Base 电脑，仅支持 4 人局，不能再加第 5 个座位"
        : null;
    const nnStartProblem = !hasNn ? null
        : smallMap ? "含 NN / NN-Base 电脑的对局仅支持基础地图（请切回基础地图，或换成 AI+）"
        : seats.length !== 4 ? `含 NN / NN-Base 电脑的对局仅限 4 人局（当前 ${seats.length} 人，${seats.length < 4 ? `还需加 ${4 - seats.length} 人` : "请移走 1 人"}）`
        : null;
    // 允许旁观（M8-4）：房主在开局设置里选的（记在浏览器里），房间里的跟着它走，等人的时候大家就看得到
    const { allowSpectate } = prefs;
    useEffect(() => {
        if (isHost && meta.phase === "waiting" && meta.allowSpectate !== allowSpectate) void setSpectate(allowSpectate);
    }, [isHost, meta.phase, meta.allowSpectate, allowSpectate]);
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
    const leave = () => {
        leaveRoom();
        navigate({ name: "home" });
    };

    return (
        <div className="waitroom">
            <section className="ui-panel ui-pad waitroom-left">
                <span className="ui-kicker">房间</span>
                <h1 className="room-code">{room.roomId}</h1>
                <div className="invite">
                    <input className="field-input" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="邀请链接" />
                    <button type="button" className="ui-btn" onClick={() => void copy()}>复制邀请</button>
                    <p className="muted">{copied ?? "朋友点开链接、登录了就能进来；也可以在首页输入房间码。"}</p>
                </div>

                <h2 className="ui-kicker seats-title">座位 {seats.length} / {MAX_SEATS}</h2>
                <ol className="seats">
                    {Array.from({ length: MAX_SEATS }, (_, i) => {
                        const entry = seats[i];
                        if (entry === undefined) return <li key={i} className="seat seat-empty"><i>{i + 1}</i>等待加入…</li>;
                        const [id, p] = entry;
                        return (
                            <li key={id} className={p.connected ? "seat" : "seat seat-offline"}>
                                <i>{i + 1}</i>
                                <b>{p.nickname}</b>
                                {/* 电脑的种类（M9-3、M9-7）：房主能切换随机 / AI / AI+，别人只看到是哪一种 */}
                                {p.bot && !isHost && (() => {
                                    const kind = BOT_KINDS.find((k) => k.id === botKindOf(p))!;
                                    return <span className="ui-tag" title={kind.text}>{kind.tag}</span>;
                                })()}
                                {p.bot && isHost && (
                                    <span className="ui-seg bot-kind" role="radiogroup" aria-label={`${p.nickname}是哪种电脑`}>
                                        {BOT_KINDS.map((k) => {
                                            const on = botKindOf(p) === k.id;
                                            const disabled = (k.id === "nn" || k.id === "nnBase") && !on && nnBlockedReason !== null;
                                            return (
                                                <button key={k.id} type="button" role="radio" aria-checked={on} className={on ? "on" : undefined}
                                                    disabled={disabled} title={disabled ? nnBlockedReason! : k.text}
                                                    onClick={() => { if (!disabled) void setBot(p.seat, k.patch); }}>{k.name}</button>
                                            );
                                        })}
                                    </span>
                                )}
                                {/* 随机电脑的两个开关（开了"无视资源"再选强度）：房主能点，别人只看到开了哪几个。AI 电脑没有开关 */}
                                {p.bot && isHost && !p.ai && (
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
                                {p.bot && !isHost && p.freeResources && <span className="ui-tag" title={`${FREE_RESOURCES_TEXT}。${strengthText(p.strength as BotStrength)}`}>无视资源 · 强度{BOT_STRENGTHS.find((s) => s.id === p.strength)?.name ?? "中"}</span>}
                                {p.bot && !isHost && p.freeTracks && <span className="ui-tag" title={FREE_TRACKS_TEXT}>无视航行轨 / 改造轨</span>}
                                {p.bot && isHost && (
                                    <button type="button" className="ui-btn ui-btn-quiet seat-remove" onClick={() => void removeBot(p.seat)} title={`把${p.nickname}移走`}>移走</button>
                                )}
                                {id === meta.hostSessionId && <span className="ui-tag ui-tag-gold">房主</span>}
                                {id === room.sessionId && <span className="ui-tag ui-tag-accent">你</span>}
                                {!p.connected && <span className="ui-tag">离线</span>}
                            </li>
                        );
                    })}
                </ol>
                <div className="add-bots">
                    {isHost && seats.length < MAX_SEATS && (
                        <>
                            <button type="button" className="ui-btn add-bot" disabled={addOtherDisabledByNn !== null}
                                title={addOtherDisabledByNn ?? RANDOM_BOT_TEXT} onClick={() => void addBot()}>＋ 加一个随机电脑</button>
                            <button type="button" className="ui-btn add-bot" disabled={addOtherDisabledByNn !== null}
                                title={addOtherDisabledByNn ?? AI_BOT_TEXT} onClick={() => void addBot("ai")}>＋ 加一个 AI 电脑</button>
                            <button type="button" className="ui-btn add-bot" disabled={addOtherDisabledByNn !== null}
                                title={addOtherDisabledByNn ?? AI_PLUS_TEXT} onClick={() => void addBot("plus")}>＋ 加一个 AI+</button>
                            <button type="button" className="ui-btn add-bot" disabled={addNnDisabledReason !== null}
                                title={addNnDisabledReason ?? AI_NN_TEXT} onClick={() => void addBot("nn")}>＋ 加一个NN</button>
                            <button type="button" className="ui-btn add-bot" disabled={addNnDisabledReason !== null}
                                title={addNnDisabledReason ?? AI_NN_BASE_TEXT} onClick={() => void addBot("nnBase")}>＋ 加一个NN-Base</button>
                        </>
                    )}
                    <AiDeclarationDialog />
                </div>
                {isHost && nnStartProblem !== null && (
                    <p className="picks-short">{nnStartProblem}</p>
                )}
                {(spectators.length > 0 || !meta.allowSpectate) && (
                    <p className="waitroom-spectators">
                        <span className="ui-kicker">旁观</span>
                        {!meta.allowSpectate && <span className="ui-tag" title="房主在开局设置里关了旁观：只有座位上的人和管理员能看">不让旁观</span>}
                        {spectators.length > 0 && <span>{spectators.length} 人在看：{spectators.join("、")}</span>}
                    </p>
                )}
                <p className="muted waitroom-note">
                    {botCount > 0 ? "电脑自己选派系、做决定、行动；开局放初始工坊时随机 / AI / AI+ 由房主替它放，NN 与 NN-Base 由神经网络自己放。随机电脑随便挑；AI 电脑开局按 BP 模拟器的统计挑胜率高的，之后每一步把能走的都试一下，挑对自己最有利的，按正常规则打；AI+ 想法和 AI 电脑一样，打分用的是调出来的数，更强；NN 融合了 @一千 的 AoI-Value 价值网络与 AI+，NN-Base 则是 baseLambda = 1 的 AoI-Value 纯原味基线（两者均仅限基础地图 4 人局，详见“AI玩家声明”）。想让随机电脑更难对付，房主可以给它开「无视资源」「无视航行轨 / 改造轨」（鼠标停在开关上看说明）。这些开局以后都不能再改。" : ""}
                    {watching
                        ? "你在旁观：座位满了（或者你点的是“旁观”）。只能看，不能操作。"
                        : `开局以后新的人就坐不下了${meta.allowSpectate ? "，只能旁观" : ""}。刷新页面不会丢座位；关掉了也能在首页"回到房间"。`}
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
                <button type="button" className="ui-btn ui-btn-quiet" onClick={leave}>离开房间</button>
            </section>

            <section className="ui-panel ui-pad waitroom-right">
                {reconnecting && <p className="ui-notice" role="status">连接断了，正在重连…</p>}
                {error && <p className="ui-notice ui-notice-error" role="alert">{error}<button type="button" onClick={clearError} aria-label="关闭提示">×</button></p>}
                {isHost ? (
                    <>
                        <div className="panel-heading-row">
                            <h2 className="panel-heading">开局设置</h2>
                            <SetupHelp extra={[SPECTATE_HELP, { title: "电脑速度", note: "房间里有电脑时才有这一组", items: BOT_SPEEDS }]} />
                        </div>
                        <GameSetupForm
                            mapId={mapId} onMap={(v) => setSetupPrefs({ mapId: v })} mode={mode} onMode={(v) => setSetupPrefs({ mode: v })}
                            reverse={reverse} onReverse={(v) => setSetupPrefs({ reverse: v })} rules={rules} onRules={(v) => setSetupPrefs({ rules: v })}
                            shortage={shortage}
                            allowSpectate={allowSpectate} onAllowSpectate={(v) => setSetupPrefs({ allowSpectate: v })}
                            disableSmallMap={hasNn} smallMapDisabledReason="房间里有 NN / NN-Base 电脑，只能使用基础地图（小地图不支持）"
                            onReset={resetSetupPrefs} isDefault={isDefaultSetup(prefs, ["mapId", "mode", "reverse", "rules", "botSpeed", "allowSpectate"])}
                        />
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
                        <button
                            type="button" className="ui-btn ui-btn-primary ui-btn-lg start-btn"
                            disabled={seats.length < 2 || shortage !== null || nnStartProblem !== null}
                            onClick={() => void startGame(mode, rules, reverse, botSpeed, mapId, communityPicks(rules), excludedPicks(rules), allowSpectate)}
                        >
                            {seats.length < 2 ? "至少 2 个座位才能开始（可以加电脑）"
                                : nnStartProblem !== null ? nnStartProblem
                                : shortage !== null ? `派系不够：要 ${shortage.need} 个，随机池里只有 ${shortage.have} 个`
                                : `开始游戏（${seats.length} 人${botCount > 0 ? `，其中 ${botCount} 个电脑` : ""}）`}
                        </button>
                    </>
                ) : (
                    <div className="waitroom-guest">
                        <i className="loading-dot" aria-hidden />
                        <h2>{watching ? "旁观中，等房主开始…" : "等房主开始…"}</h2>
                        <p className="muted">开局方式和派系规则由房主选。开局以后这里会自动换成游戏桌面{watching ? "（只能看）" : ""}。</p>
                    </div>
                )}
            </section>
        </div>
    );
}
