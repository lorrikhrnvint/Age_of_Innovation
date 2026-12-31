// 开局设置：人数（只有本地试玩要选，联机看房间里几个人）、地图、开局方式（轮抽可以选逆序）、派系规则、允许旁观（只有联机房间有）。
// 联机房间的房主、本地试玩的开始页都用这一块。
// 选项旁边不写说明：每个选项是什么意思，都放在"开局设置说明"弹窗里（SetupHelp，放在"开局设置"标题旁边）
import { useEffect, useMemo, useRef, useState } from "react";
import type { SetupMode } from "@aoi/engine/aoi";
import {
    MAP_VARIANT_LABEL, analyzeMapDef, generateRandomMap, isCustomMapId, isRandomMapId, mapRecordToDef, mapVariantOf,
    presetsForSize, type MapSize, type MapVariant, type RiverMode,
} from "@aoi/community";
import type { StartMode } from "../net.ts";
import { href } from "../app/router.ts";
import { openAccountDialog, useAccount } from "../app/account.ts";
import { FactionRulesField, rulesHelp, type FactionRules, type FactionShortage, type HelpSection } from "../aoi/FactionRulesField.tsx";
import { loadCustomMapsOnce, useCustomMaps } from "../aoi/customMaps.ts";
import { MapPreviewSvg } from "../pages/workshop/maps/MapPreviewSvg.tsx";

export type { HelpSection };

/** 地图：官方大/小地图、内置随机地图（random-base / random-small）或地图工坊自制地图（m-…） */
export type MapChoice = string;

const MAP_HELP_ITEMS: { name: string; text: string }[] = [
    { name: "基础地图", text: "版图 3~5 人那一面，9×13 网格，81 个陆地格" },
    { name: "小地图", text: "版图 1~3 人那一面，9×10 网格，59 个陆地格，人少时更挤" },
    { name: "随机地图", text: "对标 BGA 神秘大地平衡算法：按种子即时生成 0 同色相邻、单连通河道且 7 色均衡的大创版图，默认沿用官方河道仅重排 7 色，也支持精选河网或完全随机河道" },
    { name: "自制地图", text: "从「创意工坊 → 地图工坊」里大家创作并保存的 DIY 地图中选择；支持已收录、我的与未收录地图" },
];

const RIVER_MODE_OPTIONS: { id: RiverMode; label: string; title: string }[] = [
    { id: "official", label: "官方河道", title: "默认：沿用官方大/小地图黄金河道与运河，仅重新平衡生成 7 色地形" },
    { id: "preset", label: "精选河网", title: "从精选平衡河道模板库按种子或手动挑选河网骨架" },
    { id: "random", label: "随机河道", title: "按单连通与度数 1~3 约束随机生长全新河道，再优化 7 色地形" },
];

const MODES: { id: StartMode; name: string; text: string }[] = [
    { id: "sets", name: "固定组合", text: "摆 7 组「规划板 + 派系 + 回合奖励板块」，行动顺序倒过来每人选一组" },
    { id: "draft", name: "轮抽", text: "4 类东西分开摆：规划板随机拿掉 1 块摆 6 块，别的每类比人数多几个，蛇形顺序轮流拿" },
    { id: "draftAll", name: "全摆轮抽", text: "所有规划板、派系、回合奖励板块、宫殿板块都摆出来，蛇形顺序轮流拿" },
];

/** 三种开局方式在引擎里怎么写（逆序选择另算：本地试玩的 LocalPage、服务器的 GameRoom 各自换顺序） */
export const SETUP_MODES: Record<StartMode, SetupMode> = {
    sets: { kind: "sets" },
    draft: { kind: "draft", order: "snake" },
    draftAll: { kind: "draft", order: "snake", all: true },
};

const REVERSE_TEXT = "选了轮抽、全摆轮抽才有。后手玩家先拿：行动顺序最后的人第一个拿，再蛇形往回。不开就是起始玩家先拿。固定组合本来就是行动顺序倒过来选";
const CUSTOM_SETUP_TEXT = "开启后，在进入轮抽 / 选开局组合前，由房主自主设置本局的回合计分板（含第 6 轮终局计分板及可选第 2 终局计分板）、创新板块、能力板块（含船扩额外底版）与书本行动";

/**
 * "开局设置说明"按钮和它的弹窗：把每个选项的说明列出来。
 * playerCount：有没有"人数"那一组（本地试玩有）；extra：这一页自己多出来的几组（联机房间的电脑速度）
 */
export function SetupHelp({ playerCount = false, extra = [] }: { playerCount?: boolean; extra?: HelpSection[] }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const sections: HelpSection[] = [
        ...(playerCount ? [{ title: "人数", items: [{ name: "2 人", text: "双人局有一个中立派系，终局和你们一起排名区域和学科（它自己不得分）" }] }] : []),
        { title: "地图", items: MAP_HELP_ITEMS },
        { title: "开局方式", items: [...MODES, { name: "逆序选择", text: REVERSE_TEXT }, { name: "自主设置", text: CUSTOM_SETUP_TEXT }] },
        ...rulesHelp(),
        ...extra,
    ];
    return (
        <>
            <button type="button" className="ui-btn ui-btn-sm setup-help-btn" onClick={() => dialog.current?.showModal()}>开局设置说明</button>
            {/* 浏览器自带的 <dialog>：按 Esc 关上；点框外面那层也关上（框本身没有内边距，点到的是 dialog 自己就是点在框外） */}
            <dialog
                ref={dialog} className="site-dialog setup-help" aria-labelledby="setup-help-title"
                onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
            >
                <div className="setup-help-box">
                    <header>
                        <h2 id="setup-help-title">开局设置说明</h2>
                        <button type="button" className="ui-btn ui-btn-sm" onClick={() => dialog.current?.close()}>关闭</button>
                    </header>
                    <div className="setup-help-body">
                        {sections.map((s) => (
                            <section key={s.title}>
                                <h3 className="ui-kicker">{s.title}</h3>
                                {s.note !== undefined && <p className="muted">{s.note}</p>}
                                <dl>
                                    {s.items.map((i) => (
                                        <div key={i.name}>
                                            <dt>{i.name}</dt>
                                            <dd>{i.text}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </section>
                        ))}
                        <p className="muted">这些设置会记在这个浏览器里，下次打开还是这样；想回到一开始的样子，点开局设置最下面的“恢复默认”。</p>
                    </div>
                </div>
            </dialog>
        </>
    );
}

interface Props {
    mapId: MapChoice;
    onMap: (mapId: MapChoice) => void;
    /** 随机地图参数（不传时默认官方河道、不指定模板与种子） */
    randomRiverMode?: RiverMode;
    onRandomRiverMode?: (mode: RiverMode) => void;
    randomPresetId?: string;
    onRandomPresetId?: (presetId: string) => void;
    randomSeed?: string;
    onRandomSeed?: (seed: string) => void;
    mode: StartMode;
    onMode: (mode: StartMode) => void;
    /** 逆序选择：轮抽时后手玩家先拿 */
    reverse: boolean;
    onReverse: (reverse: boolean) => void;
    /** 自主设置：开局轮抽前由房主亲自设置回合计分板、创新板、能力板、书本行动 */
    customSetup?: boolean;
    onCustomSetup?: (customSetup: boolean) => void;
    rules: FactionRules;
    onRules: (rules: FactionRules) => void;
    /** 派系不够摆时（aoi/FactionRulesField.tsx 的 factionShortage）传进来，在官方派系的名单下面提示；够就不传或传 null */
    shortage?: FactionShortage | null;
    /** 不传就不显示人数 */
    playerCount?: number;
    onPlayerCount?: (n: number) => void;
    /** 人数下限（联机等候室里不能低于当前已坐人数） */
    minPlayerCount?: number;
    /** 允许旁观（M8-4，只有联机房间有）：不传就不显示这个开关 */
    allowSpectate?: boolean;
    onAllowSpectate?: (allow: boolean) => void;
    /** 超时提醒开关与提醒时间（只有联机房间有，默认开启、默认 3 分钟）：不传就不显示 */
    timeoutReminder?: boolean;
    onTimeoutReminder?: (on: boolean) => void;
    timeoutMinutes?: number;
    onTimeoutMinutes?: (minutes: number) => void;
    /** 房间里有 NN 电脑时禁止切到小地图 */
    disableSmallMap?: boolean;
    smallMapDisabledReason?: string;
    /** 传了就在最下面显示"恢复默认"（设置和默认的一样时不显示按钮） */
    onReset?: () => void;
    isDefault?: boolean;
}

export function GameSetupForm({
    mapId, onMap,
    randomRiverMode = "official", onRandomRiverMode,
    randomPresetId = "", onRandomPresetId,
    randomSeed = "", onRandomSeed,
    mode, onMode, reverse, onReverse, customSetup, onCustomSetup, rules, onRules, shortage, playerCount, onPlayerCount, minPlayerCount = 2, allowSpectate, onAllowSpectate, timeoutReminder, onTimeoutReminder, timeoutMinutes, onTimeoutMinutes, disableSmallMap, smallMapDisabledReason, onReset, isDefault,
}: Props) {
    const account = useAccount((s) => s.account);
    const { entries: customMaps, loaded: mapsLoaded, needLogin: mapsNeedLogin } = useCustomMaps();
    const isRandom = isRandomMapId(mapId);
    const isCustom = isCustomMapId(mapId);
    // 点“自制地图”时即使还没有选中具体 m-… 也展开自制列表面板
    const [pickingCustom, setPickingCustom] = useState(isCustom);
    const [customVariantFilter, setCustomVariantFilter] = useState<"all" | MapVariant>("all");
    const showCustomPanel = isCustom || pickingCustom;
    useEffect(() => {
        if (isCustom) setPickingCustom(true);
        else if (mapId === "aoi-base" || mapId === "aoi-small" || isRandom) setPickingCustom(false);
    }, [mapId, isCustom, isRandom]);
    useEffect(() => {
        if (showCustomPanel && account !== null) void loadCustomMapsOnce();
    }, [showCustomPanel, account]);

    const randomSize: MapSize = mapId === "random-small" ? "small" : "base";
    const sizePresets = useMemo(() => presetsForSize(randomSize), [randomSize]);
    // 填了种子时（或用户点“试看样例”）实时展示随机图预览
    const [sampleKey, setSampleKey] = useState<string | null>(null);
    const previewSeed = randomSeed.trim() || sampleKey;
    const randomPreview = useMemo(() => {
        if (!isRandom || !previewSeed) return null;
        return generateRandomMap({
            size: randomSize,
            variant: rules.ships ? "ships" : "base",
            riverMode: randomRiverMode,
            ...(randomRiverMode === "preset" && randomPresetId ? { presetId: randomPresetId } : {}),
            seed: previewSeed,
        });
    }, [isRandom, randomSize, rules.ships, randomRiverMode, randomPresetId, previewSeed]);

    const selectedCustom = useMemo(
        () => (isCustom ? customMaps.find((m) => m.id === mapId) ?? null : null),
        [isCustom, customMaps, mapId],
    );
    const selectedCustomDef = useMemo(
        () => (selectedCustom ? mapRecordToDef(selectedCustom.record, selectedCustom.id) : null),
        [selectedCustom],
    );
    const selectedCustomAnalysis = useMemo(
        () => (selectedCustomDef ? analyzeMapDef(selectedCustomDef, selectedCustom?.record.size) : null),
        [selectedCustomDef, selectedCustom],
    );

    const mapTab: "base" | "small" | "random" | "custom" = showCustomPanel
        ? "custom"
        : isRandom
            ? "random"
            : mapId === "aoi-small"
                ? "small"
                : "base";
    const nonBaseBlocked = disableSmallMap === true;

    const filteredCustomMaps = customVariantFilter === "all"
        ? customMaps
        : customMaps.filter((m) => mapVariantOf(m.record) === customVariantFilter);
    const baseCustomCount = customMaps.filter((m) => mapVariantOf(m.record) === "base").length;
    const shipsCustomCount = customMaps.filter((m) => mapVariantOf(m.record) === "ships").length;
    const adoptedMaps = filteredCustomMaps.filter((m) => m.adopted);
    const myUnadoptedMaps = account ? filteredCustomMaps.filter((m) => !m.adopted && m.owner === account.id) : [];
    const otherUnadoptedMaps = filteredCustomMaps.filter((m) => !m.adopted && (!account || m.owner !== account.id));
    const selectedCustomVariant = selectedCustom ? mapVariantOf(selectedCustom.record) : null;

    return (
        <div className="setup-form">
            {playerCount !== undefined && onPlayerCount && (
                <section>
                    <h3 className="ui-kicker">人数</h3>
                    <div className="ui-seg" role="radiogroup" aria-label="人数">
                        {[2, 3, 4, 5].map((n) => (
                            <button
                                key={n} type="button" role="radio" aria-checked={playerCount === n}
                                className={playerCount === n ? "on" : undefined}
                                disabled={n < minPlayerCount}
                                title={n < minPlayerCount ? `当前已坐 ${minPlayerCount} 人，人数不能少于已坐人数` : undefined}
                                onClick={() => onPlayerCount(n)}
                            >
                                {n} 人
                            </button>
                        ))}
                    </div>
                </section>
            )}
            <section>
                <h3 className="ui-kicker">地图</h3>
                <div className="ui-seg setup-map-tabs" role="radiogroup" aria-label="地图">
                    <button
                        type="button" role="radio" aria-checked={mapTab === "base"}
                        className={mapTab === "base" ? "on" : undefined}
                        title="版图 3~5 人那一面，81 个陆地格"
                        onClick={() => { setPickingCustom(false); onMap("aoi-base"); }}
                    >
                        基础地图
                    </button>
                    <button
                        type="button" role="radio" aria-checked={mapTab === "small"}
                        className={mapTab === "small" ? "on" : undefined}
                        disabled={nonBaseBlocked}
                        title={nonBaseBlocked ? smallMapDisabledReason : "版图 1~3 人那一面，59 个陆地格"}
                        onClick={() => { if (!nonBaseBlocked) { setPickingCustom(false); onMap("aoi-small"); } }}
                    >
                        小地图
                    </button>
                    <button
                        type="button" role="radio" aria-checked={mapTab === "random"}
                        className={mapTab === "random" ? "on" : undefined}
                        disabled={nonBaseBlocked}
                        title={nonBaseBlocked ? smallMapDisabledReason : "开局按 BGA 平衡算法即时生成大创随机地图"}
                        onClick={() => {
                            if (nonBaseBlocked) return;
                            setPickingCustom(false);
                            onMap(mapId === "random-small" ? "random-small" : "random-base");
                        }}
                    >
                        随机地图
                    </button>
                    <button
                        type="button" role="radio" aria-checked={mapTab === "custom"}
                        className={mapTab === "custom" ? "on" : undefined}
                        disabled={nonBaseBlocked}
                        title={nonBaseBlocked ? smallMapDisabledReason : "从创意工坊 → 地图工坊选择自制地图"}
                        onClick={() => {
                            if (nonBaseBlocked) return;
                            setPickingCustom(true);
                            if (account !== null) void loadCustomMapsOnce();
                        }}
                    >
                        自制地图
                    </button>
                </div>

                {mapTab === "random" && (
                    <div className="setup-map-sub">
                        <div className="setup-map-row">
                            <span className="setup-map-label">规格</span>
                            <div className="ui-seg" role="radiogroup" aria-label="随机地图规格">
                                <button
                                    type="button" role="radio" aria-checked={randomSize === "base"}
                                    className={randomSize === "base" ? "on" : undefined}
                                    onClick={() => { onMap("random-base"); onRandomPresetId?.(""); }}
                                >
                                    大地图 9×13
                                </button>
                                <button
                                    type="button" role="radio" aria-checked={randomSize === "small"}
                                    className={randomSize === "small" ? "on" : undefined}
                                    onClick={() => { onMap("random-small"); onRandomPresetId?.(""); }}
                                >
                                    小地图 9×10
                                </button>
                            </div>
                        </div>
                        <div className="setup-map-row">
                            <span className="setup-map-label">河道</span>
                            <div className="ui-seg" role="radiogroup" aria-label="随机地图河道模式">
                                {RIVER_MODE_OPTIONS.map((opt) => (
                                    <button
                                        key={opt.id} type="button" role="radio" aria-checked={randomRiverMode === opt.id}
                                        className={randomRiverMode === opt.id ? "on" : undefined}
                                        title={opt.title}
                                        onClick={() => { onRandomRiverMode?.(opt.id); if (opt.id !== "preset") onRandomPresetId?.(""); }}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        {randomRiverMode === "preset" && (
                            <div className="setup-map-row">
                                <span className="setup-map-label">模板</span>
                                <select
                                    className="field-input setup-map-select"
                                    value={randomPresetId}
                                    onChange={(e) => onRandomPresetId?.(e.target.value)}
                                >
                                    <option value="">开局按种子随机挑选河网模板</option>
                                    {sizePresets.map((p) => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        <div className="setup-map-row">
                            <span className="setup-map-label">种子</span>
                            <input
                                className="field-input setup-map-seed"
                                value={randomSeed}
                                maxLength={40}
                                placeholder="留空＝开局自动随机"
                                onChange={(e) => onRandomSeed?.(e.target.value)}
                            />
                            <button
                                type="button"
                                className="ui-btn ui-btn-sm ui-btn-quiet"
                                onClick={() => setSampleKey(`预览-${Math.floor(Math.random() * 100000)}`)}
                            >
                                {randomPreview ? "换一张试看" : "试看样例"}
                            </button>
                        </div>
                        {randomPreview && (
                            <div className="setup-map-preview">
                                <MapPreviewSvg def={randomPreview.def} className="setup-map-svg" />
                                <div className="setup-map-meta">
                                    <b>{randomSeed.trim() ? `已锁定种子：${randomSeed.trim()}` : "随机效果样例（实际开局另行随机）"}</b>
                                    <small className="muted">
                                        {randomPreview.analysis.landCount} 陆 / {randomPreview.analysis.riverCount} 河 · {randomPreview.analysis.bridgePairs.length} 处架桥 · 平衡分 {randomPreview.analysis.balanceScore}
                                    </small>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {mapTab === "custom" && (
                    <div className="setup-map-sub">
                        {account === null || mapsNeedLogin ? (
                            <p className="muted setup-map-tip">
                                地图工坊的自制地图需要<button type="button" className="link-btn" onClick={() => openAccountDialog("login", "登录以后选用自制地图")}>登录</button>后才能浏览和选用。
                            </p>
                        ) : !mapsLoaded ? (
                            <p className="muted setup-map-tip">正在读取地图工坊列表…</p>
                        ) : customMaps.length === 0 ? (
                            <p className="muted setup-map-tip">
                                还没有保存到服务器的自制地图。去<a href={href({ name: "workshop", section: "maps" })}>创意工坊 → 地图工坊</a>创作或随机生成一张吧。
                            </p>
                        ) : (
                            <>
                                <div className="setup-map-row">
                                    <span className="setup-map-label">类型</span>
                                    <div className="ui-seg" role="radiogroup" aria-label="自制地图类型筛选">
                                        <button
                                            type="button" role="radio" aria-checked={customVariantFilter === "all"}
                                            className={customVariantFilter === "all" ? "on" : undefined}
                                            onClick={() => setCustomVariantFilter("all")}
                                        >
                                            全部（{customMaps.length}）
                                        </button>
                                        <button
                                            type="button" role="radio" aria-checked={customVariantFilter === "base"}
                                            className={customVariantFilter === "base" ? "on" : undefined}
                                            onClick={() => setCustomVariantFilter("base")}
                                        >
                                            基础地图（{baseCustomCount}）
                                        </button>
                                        <button
                                            type="button" role="radio" aria-checked={customVariantFilter === "ships"}
                                            className={customVariantFilter === "ships" ? "on" : undefined}
                                            onClick={() => setCustomVariantFilter("ships")}
                                        >
                                            船扩地图（{shipsCustomCount}）
                                        </button>
                                    </div>
                                </div>
                                {filteredCustomMaps.length === 0 ? (
                                    <p className="muted setup-map-tip">
                                        当前分类下还没有自制{customVariantFilter === "ships" ? "船扩地图" : "基础地图"}。
                                    </p>
                                ) : (
                                    <div className="setup-map-picker">
                                        {[
                                            { label: "已收录", list: adoptedMaps },
                                            { label: "我的未收录", list: myUnadoptedMaps },
                                            { label: "大家的未收录", list: otherUnadoptedMaps },
                                        ].filter((g) => g.list.length > 0).map((g) => (
                                            <div key={g.label} className="setup-map-group">
                                                <small className="muted">{g.label}（{g.list.length}）</small>
                                                <div className="setup-map-chips">
                                                    {g.list.map((m) => {
                                                        const mv = mapVariantOf(m.record);
                                                        return (
                                                            <button
                                                                key={m.id}
                                                                type="button"
                                                                className={mapId === m.id ? "ui-btn ui-btn-sm ui-btn-primary" : "ui-btn ui-btn-sm"}
                                                                title={`${m.record.name} · ${MAP_VARIANT_LABEL[mv]} · 作者：${m.first?.author || m.author || "匿名"} · ${m.record.size === "small" ? "小地图" : "大地图"}`}
                                                                onClick={() => onMap(m.id)}
                                                            >
                                                                {m.record.name}
                                                                <small> {mv === "ships" ? "船扩" : "基础"}·{m.record.size === "small" ? "小" : "大"}</small>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {selectedCustom && selectedCustomDef && selectedCustomAnalysis && selectedCustomVariant && (
                                    <div className="setup-map-preview">
                                        <MapPreviewSvg def={selectedCustomDef} className="setup-map-svg" />
                                        <div className="setup-map-meta">
                                            <b>{selectedCustom.record.name}</b>
                                            <small className="muted">
                                                {MAP_VARIANT_LABEL[selectedCustomVariant]} · 作者：{selectedCustom.first?.author || selectedCustom.author || "匿名"} · {selectedCustom.record.size === "small" ? "小地图 9×10" : "大地图 9×13"} · {selectedCustomAnalysis.landCount} 陆 / {selectedCustomAnalysis.riverCount} 河 · {selectedCustomAnalysis.bridgePairs.length} 架桥 · 平衡分 {selectedCustomAnalysis.balanceScore}
                                            </small>
                                            {selectedCustomVariant === "ships" && !rules.ships && (
                                                <small className="muted">提示：这是一张船扩地图，开启下方「船扩」规则可启用其运河与航行玩法。</small>
                                            )}
                                            {selectedCustomVariant === "base" && rules.ships && (
                                                <small className="muted">提示：这是一张基础地图（不含船扩运河），仍可在船扩对局中使用。</small>
                                            )}
                                            {selectedCustom.record.description && <small className="muted">{selectedCustom.record.description}</small>}
                                        </div>
                                    </div>
                                )}
                                <p className="muted setup-map-tip">
                                    想新建或微调地图？前往<a href={href({ name: "workshop", section: "maps" })}>创意工坊 → 地图工坊</a>。
                                </p>
                            </>
                        )}
                    </div>
                )}
            </section>
            <section>
                <h3 className="ui-kicker">开局方式</h3>
                <div className="switch-row">
                    <div className="ui-seg" role="radiogroup" aria-label="开局方式">
                        {MODES.map((m) => (
                            <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={mode === m.id ? "on" : undefined} onClick={() => onMode(m.id)}>
                                {m.name}
                            </button>
                        ))}
                    </div>
                    {/* 固定组合本来就是行动顺序倒过来（后手先选），只有轮抽要选。开关和上面那排按钮并排 */}
                    {mode !== "sets" && (
                        <label className="switch">
                            <input type="checkbox" role="switch" checked={reverse} onChange={(e) => onReverse(e.target.checked)} />
                            <span className="switch-track" aria-hidden />
                            <strong className="switch-text">逆序选择</strong>
                        </label>
                    )}
                    {customSetup !== undefined && onCustomSetup && (
                        <label className="switch" title={CUSTOM_SETUP_TEXT}>
                            <input type="checkbox" role="switch" checked={customSetup} onChange={(e) => onCustomSetup(e.target.checked)} />
                            <span className="switch-track" aria-hidden />
                            <strong className="switch-text">自主设置</strong>
                        </label>
                    )}
                </div>
            </section>
            <FactionRulesField value={rules} onChange={onRules} shortage={shortage} />
            {timeoutReminder !== undefined && onTimeoutReminder && (
                <section>
                    <h3 className="ui-kicker">超时提醒</h3>
                    <div className="switch-row timeout-setup-row">
                        <label className="switch">
                            <input type="checkbox" role="switch" checked={timeoutReminder} onChange={(e) => onTimeoutReminder(e.target.checked)} />
                            <span className="switch-track" aria-hidden />
                            <strong className="switch-text">超时提醒</strong>
                        </label>
                        {timeoutReminder && timeoutMinutes !== undefined && onTimeoutMinutes && (
                            <TimeoutMinutesControl value={timeoutMinutes} onChange={onTimeoutMinutes} />
                        )}
                    </div>
                </section>
            )}
            {allowSpectate !== undefined && onAllowSpectate && (
                <section>
                    <h3 className="ui-kicker">旁观</h3>
                    <div className="switch-row">
                        <label className="switch">
                            <input type="checkbox" role="switch" checked={allowSpectate} onChange={(e) => onAllowSpectate(e.target.checked)} />
                            <span className="switch-track" aria-hidden />
                            <strong className="switch-text">允许旁观</strong>
                        </label>
                    </div>
                </section>
            )}
            {onReset && !isDefault && (
                <p className="setup-prefs">
                    <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={onReset}>恢复默认</button>
                </p>
            )}
        </div>
    );
}

const TIMEOUT_PRESETS = [1, 2, 3, 5, 10] as const;

/** 超时提醒时长设置：快捷档位（1 / 2 / 3 / 5 / 10 分钟）+ 自定义分钟数输入（1~120 分钟） */
function TimeoutMinutesControl({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
    const [draft, setDraft] = useState(String(value));
    useEffect(() => {
        setDraft(String(value));
    }, [value]);

    const commit = (raw: string) => {
        const n = Math.floor(Number(raw));
        if (Number.isFinite(n) && n >= 1 && n <= 120) {
            onChange(n);
            setDraft(String(n));
        } else {
            setDraft(String(value));
        }
    };

    return (
        <div className="timeout-setting">
            <div className="ui-seg timeout-presets" role="radiogroup" aria-label="提醒时间">
                {TIMEOUT_PRESETS.map((m) => (
                    <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={value === m}
                        className={value === m ? "on" : undefined}
                        onClick={() => onChange(m)}
                    >
                        {m} 分钟
                    </button>
                ))}
            </div>
            <label className="timeout-custom">
                <span>自定义</span>
                <input
                    type="number"
                    className="field-input timeout-input num"
                    min={1}
                    max={120}
                    step={1}
                    inputMode="numeric"
                    aria-label="自定义提醒时间（分钟）"
                    value={draft}
                    onChange={(e) => {
                        const raw = e.target.value;
                        setDraft(raw);
                        const n = Math.floor(Number(raw));
                        if (raw !== "" && Number.isFinite(n) && n >= 1 && n <= 120) onChange(n);
                    }}
                    onBlur={(e) => commit(e.target.value)}
                />
                <span>分钟</span>
            </label>
        </div>
    );
}
