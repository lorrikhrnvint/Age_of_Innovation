import { useState } from "react";
import type { MapDef, SetupMode } from "@aoi/engine/aoi";
import { generateRandomMap, isCustomMapId, isRandomMapId, mapRecordToDef } from "@aoi/community";
import { Shell } from "../app/Shell.tsx";
import { factionShortage, rulesToOptions } from "../aoi/FactionRulesField.tsx";
import { useCustomMaps } from "../aoi/customMaps.ts";
import { LocalPlay } from "../aoi/LocalPlay.tsx";
import { clearNotice, hasSavedGame, resumeSavedGame, startFromMock, startLocalGame, useLocalGame } from "../aoi/localGame.ts";
import { GameSetupForm, SETUP_MODES, SetupHelp } from "../ui/GameSetupForm.tsx";
import { isDefaultSetup, resetSetupPrefs, setSetupPrefs, useSetupPrefs } from "../ui/setupPrefs.ts";
import { backToWorkshop } from "./workshop/draft.ts";
import { backToMapWorkshop } from "./workshop/maps/mapDraft.ts";

/** #/local：还没开局是开始页（套在外壳里），开局以后是整张桌面 */
export function LocalPage() {
    const started = useLocalGame((s) => s.state !== null);
    // 这局是从派系工坊或地图工坊点"试玩"开的：顶栏多一个按钮，回工坊接着改
    const fromWorkshop = useLocalGame((s) => s.start?.kind === "new" && s.start.workshop !== undefined);
    const fromMapWorkshop = useLocalGame((s) => s.start?.kind === "new" && s.start.mapWorkshop !== undefined);
    if (!started) return <Shell><LocalStart /></Shell>;
    return (
        <LocalPlay extra={fromWorkshop
            ? <button type="button" className="btn" title="回派系工坊接着改这个派系。这一局留着，之后还能从“本地试玩”回来接着打" onClick={backToWorkshop}>← 回到派系工坊</button>
            : fromMapWorkshop
                ? <button type="button" className="btn" title="回地图工坊接着改这张地图。这一局留着，之后还能从“本地试玩”回来接着打" onClick={backToMapWorkshop}>← 回到地图工坊</button>
                : undefined} />
    );
}

/** 本地试玩的开始页：左边开局设置，右边名字、种子和按钮 */
function LocalStart() {
    const notice = useLocalGame((s) => s.notice);
    const customMaps = useCustomMaps((s) => s.entries);
    // 人数、地图、开局方式、派系规则：上次选的（记在浏览器里，见 ui/setupPrefs.ts）
    const prefs = useSetupPrefs();
    const { playerCount, mapId, randomRiverMode, randomPresetId, randomSeed, mode, reverse, customSetup, rules } = prefs;
    // 种子决定这一局的随机结果（派系、板块怎么摆）。同一个种子开出来的局一模一样，方便重现问题
    const [seed, setSeed] = useState(() => `试玩-${Math.floor(Math.random() * 100000)}`);
    const [names, setNames] = useState(["", "", "", "", ""]);
    const saved = hasSavedGame();
    // 自选官方派系去掉太多时，剩下的不够摆：不让开始
    const shortage = factionShortage(rules, playerCount, SETUP_MODES[mode]);
    const missingCustomMap = isCustomMapId(mapId) && !customMaps.some((m) => m.id === mapId);

    const start = () => {
        const finalNames = names.slice(0, playerCount).map((n, i) => n.trim() || `玩家${i + 1}`);
        // 逆序选择：轮抽的顺序换成逆序蛇形（后手先拿）
        const base = SETUP_MODES[mode];
        const setupMode: SetupMode = base.kind === "draft" && reverse ? { ...base, order: "reverseSnake" } : base;
        let finalMapId = mapId;
        let customMap: MapDef | undefined;
        if (isRandomMapId(mapId)) {
            const gen = generateRandomMap({
                size: mapId === "random-small" ? "small" : "base",
                variant: rules.ships ? "ships" : "base",
                riverMode: randomRiverMode,
                ...(randomRiverMode === "preset" && randomPresetId ? { presetId: randomPresetId } : {}),
                seed: randomSeed.trim() || seed,
            });
            finalMapId = gen.def.id;
            customMap = gen.def;
        } else if (isCustomMapId(mapId)) {
            const entry = customMaps.find((m) => m.id === mapId);
            if (!entry) return;
            customMap = mapRecordToDef(entry.record, entry.id);
        }
        startLocalGame({
            kind: "new",
            options: {
                playerCount,
                mapId: finalMapId,
                ...(customMap ? { customMap } : {}),
                setupMode,
                ...(customSetup ? { customSetup: true, customSetupSeat: 0 } : {}),
                ...rulesToOptions(rules),
            },
            seed,
        }, finalNames);
    };

    return (
        <div className="local">
            <header className="page-head">
                <span className="ui-kicker">不联机</span>
                <h1>本地试玩</h1>
                <p className="muted">
                    不连服务器，一台电脑上轮流操作。每一步都交给你写的引擎：<code>validateMove</code> 说可以才 <code>applyMove</code>。
                </p>
            </header>
            {notice && <p className="ui-notice ui-notice-error" role="alert">{notice}<button type="button" onClick={clearNotice} aria-label="关闭提示">×</button></p>}

            <div className="local-grid">
                <section className="ui-panel ui-pad">
                    <div className="panel-heading-row">
                        <h2 className="panel-heading">开局设置</h2>
                        <SetupHelp playerCount />
                    </div>
                    <GameSetupForm
                        mapId={mapId} onMap={(v) => setSetupPrefs({ mapId: v })}
                        randomRiverMode={randomRiverMode} onRandomRiverMode={(v) => setSetupPrefs({ randomRiverMode: v })}
                        randomPresetId={randomPresetId} onRandomPresetId={(v) => setSetupPrefs({ randomPresetId: v })}
                        randomSeed={randomSeed} onRandomSeed={(v) => setSetupPrefs({ randomSeed: v })}
                        mode={mode} onMode={(v) => setSetupPrefs({ mode: v })}
                        reverse={reverse} onReverse={(v) => setSetupPrefs({ reverse: v })}
                        customSetup={customSetup} onCustomSetup={(v) => setSetupPrefs({ customSetup: v })}
                        rules={rules} onRules={(v) => setSetupPrefs({ rules: v })}
                        shortage={shortage}
                        playerCount={playerCount} onPlayerCount={(v) => setSetupPrefs({ playerCount: v })}
                        onReset={resetSetupPrefs} isDefault={isDefaultSetup(prefs, ["playerCount", "mapId", "randomRiverMode", "randomPresetId", "randomSeed", "mode", "reverse", "customSetup", "rules"])}
                    />
                </section>

                <section className="ui-panel ui-pad local-side">
                    <h2 className="panel-heading">座位</h2>
                    <div className="local-names">
                        {names.slice(0, playerCount).map((n, i) => (
                            <label key={i} className="field">
                                <span>座位 {i + 1}</span>
                                <input
                                    className="field-input" value={n} maxLength={8} placeholder={`玩家${i + 1}`}
                                    onChange={(e) => setNames(names.map((x, k) => (k === i ? e.target.value : x)))}
                                />
                            </label>
                        ))}
                    </div>
                    <label className="field">
                        <span>随机种子 <small className="muted">同一个种子开出来的局一模一样</small></span>
                        <input className="field-input" value={seed} onChange={(e) => setSeed(e.target.value)} />
                    </label>

                    <button type="button" className="ui-btn ui-btn-primary ui-btn-lg start-btn" disabled={shortage !== null || missingCustomMap} onClick={start}>
                        {shortage !== null
                            ? `派系不够：要 ${shortage.need} 个，随机池里只有 ${shortage.have} 个`
                            : missingCustomMap
                                ? "请先在地图栏选择一张可用的自制地图"
                                : `开始（${playerCount} 人）`}
                    </button>
                    <div className="local-more">
                        {saved && <button type="button" className="ui-btn" onClick={resumeSavedGame}>继续上次的试玩</button>}
                        <button type="button" className="ui-btn ui-btn-quiet" onClick={startFromMock}>从示例局面开始</button>
                    </div>
                    <p className="muted local-note">
                        每一步都存在这个浏览器里（只存开局设置和指令，读档时用引擎从头重放）。改了引擎以后点"继续上次的试玩"，看到的就是新引擎算出来的结果。
                    </p>
                </section>
            </div>
        </div>
    );
}
