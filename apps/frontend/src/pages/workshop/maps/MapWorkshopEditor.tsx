// 地图工坊编辑器（#/workshop/maps/edit）：
//  - 支持标准大地图（9×13）与小地图（9×10）两种官方同规格画布
//  - 集成 BGA 风格随机地图生成器（默认官方河道仅重排 7 色，也支持精选河网与完全随机河道，以及“锁定当前手绘河道重排 7 色”）
//  - 可视化 7 色地形/河流/船扩运河画笔 + 撤销重做 + 实时平衡体检（红错拦截 / 黄警提示 / 0~100 平衡分）
//  - 一键本地试玩、保存到服务器、管理员收录、JSON 导入/导出
import "../workshop.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { TERRAIN_WHEEL, parseMap, type HexId, type Terrain } from "@aoi/engine/aoi";
import {
    CODE_BY_TERRAIN, MAP_VARIANT_LABEL, emptyMapRecord, generateRandomMap, mapRecordId, mapRecordToDef,
    mapVariantOf, normalizeMapRecord, presetsForSize, validateMapRecord,
    type MapRecord, type MapSize, type MapVariant, type RiverMode,
} from "@aoi/community";
import { Shell } from "../../../app/Shell.tsx";
import { requireLogin, useAccount } from "../../../app/account.ts";
import { navigate } from "../../../app/router.ts";
import { TERRAIN_COLOR } from "../../../aoi/colors.ts";
import { TERRAIN_NAME } from "../../../aoi/labels.ts";
import {
    adoptCustomMap, canEditMap, loadCustomMapsOnce, saveCustomMap, useCustomMaps,
} from "../../../aoi/customMaps.ts";
import { startLocalGame } from "../../../aoi/localGame.ts";
import {
    deleteMapDrafts, saveMapDraftToList, setMapWorkshopDraft, setMapWorkshopNotice,
    useMapWorkshopDraft, useMapWorkshopNotice,
} from "./mapDraft.ts";
import { MapPreviewSvg } from "./MapPreviewSvg.tsx";

type Brush = Terrain | "river" | "canal";

const RIVER_MODES: { id: RiverMode; label: string; hint: string }[] = [
    { id: "official", label: "官方河道", hint: "默认：沿用官方大/小地图河道与运河，仅重新平衡生成 7 色地形" },
    { id: "preset", label: "精选河网", hint: "从精选平衡河道模板库挑选河网骨架并优化 7 色" },
    { id: "random", label: "完全随机", hint: "随机生长单连通、度数 1~3 的全新河道并优化 7 色" },
];

export function MapWorkshopEditor() {
    const account = useAccount((s) => s.account);
    const { entries, writable } = useCustomMaps();
    const draft = useMapWorkshopDraft((s) => s.current);
    const notice = useMapWorkshopNotice((s) => (s.notice?.page === undefined ? s.notice : null));

    const [record, setRecord] = useState<MapRecord>(() => normalizeMapRecord(draft.record));
    const [undoStack, setUndoStack] = useState<MapRecord[]>([]);
    const [redoStack, setRedoStack] = useState<MapRecord[]>([]);
    const [brush, setBrush] = useState<Brush>("desert");
    const [canalFirst, setCanalFirst] = useState<HexId | null>(null);
    const [textured, setTextured] = useState(true);
    const [showLabels, setShowLabels] = useState(true);
    const [showBridges, setShowBridges] = useState(false);
    const [showIssues, setShowIssues] = useState(true);
    const [canvasZoomed, setCanvasZoomed] = useState(false);
    const [touchDrag, setTouchDrag] = useState(false);
    const [busy, setBusy] = useState(false);

    // 随机生成器状态（默认：官方河道仅重排 7 色）
    const [riverMode, setRiverMode] = useState<RiverMode>(() => record.generator?.riverMode ?? "official");
    const [presetId, setPresetId] = useState<string>(() => record.generator?.presetId ?? "");
    const [seed, setSeed] = useState<string>(() => record.generator?.seed ?? `aoi-${Math.floor(Math.random() * 100000)}`);
    const importRef = useRef<HTMLInputElement>(null);
    const strokePushedRef = useRef(false);

    useEffect(() => { void loadCustomMapsOnce(); }, []);

    // 切换不同卡片进编辑器时同步草稿
    const draftKeySig = `${draft.base ?? ""}|${draft.key ?? ""}|${mapRecordId(draft.record)}`;
    const prevSig = useRef(draftKeySig);
    useEffect(() => {
        if (prevSig.current !== draftKeySig) {
            prevSig.current = draftKeySig;
            const norm = normalizeMapRecord(draft.record);
            setRecord(norm);
            setUndoStack([]);
            setRedoStack([]);
            setCanalFirst(null);
            if (mapVariantOf(norm) === "base") setBrush((b) => (b === "canal" ? "desert" : b));
            if (norm.generator) {
                setRiverMode(norm.generator.riverMode);
                setPresetId(norm.generator.presetId ?? "");
                setSeed(norm.generator.seed);
            }
        }
    }, [draftKeySig, draft.record]);

    const variant = mapVariantOf(record);
    const saved = useMemo(() => (draft.base ? entries.find((m) => m.id === draft.base) : undefined), [entries, draft.base]);
    const locked = saved !== undefined && !canEditMap(saved, account);
    const currentId = useMemo(() => mapRecordId(record), [record]);
    const changed = saved === undefined || currentId !== saved.id;

    const validation = useMemo(() => validateMapRecord(record), [record]);
    const def = useMemo(() => mapRecordToDef(record, currentId), [record, currentId]);
    const geo = useMemo(() => {
        try { return parseMap(def); } catch { return null; }
    }, [def]);
    const presets = useMemo(() => presetsForSize(record.size), [record.size]);

    const syncDraftRecord = (next: MapRecord) => {
        setRecord(next);
        setMapWorkshopDraft({ ...draft, record: next });
        prevSig.current = `${draft.base ?? ""}|${draft.key ?? ""}|${mapRecordId(next)}`;
    };

    const commit = (next: MapRecord, pushUndo = true) => {
        if (pushUndo) {
            setUndoStack((s) => [...s.slice(-39), record]);
            setRedoStack([]);
        }
        syncDraftRecord(next);
    };

    const undo = () => {
        if (undoStack.length === 0) return;
        const prev = undoStack[undoStack.length - 1];
        setUndoStack((s) => s.slice(0, -1));
        setRedoStack((s) => [record, ...s]);
        setCanalFirst(null);
        if (mapVariantOf(prev) === "base") setBrush((b) => (b === "canal" ? "desert" : b));
        syncDraftRecord(prev);
    };

    const redo = () => {
        if (redoStack.length === 0) return;
        const [next, ...rest] = redoStack;
        setRedoStack(rest);
        setUndoStack((s) => [...s, record]);
        setCanalFirst(null);
        if (mapVariantOf(next) === "base") setBrush((b) => (b === "canal" ? "desert" : b));
        syncDraftRecord(next);
    };

    /** 在指定格落笔（地形 / 河流 / 运河） */
    const paintHex = (id: HexId, isDrag: boolean) => {
        if (locked || geo === null) return;
        if (!isDrag) strokePushedRef.current = false;
        const h = geo.byId[id];
        if (!h) return;

        if (brush === "canal") {
            if (isDrag) return;
            if (!h.river) {
                setMapWorkshopNotice({ text: "运河两端都必须点在河流格上", bad: true });
                return;
            }
            if (canalFirst === null) {
                setCanalFirst(id);
                setMapWorkshopNotice({ text: `已选运河起点 ${id}，请再点另一格河流` });
                return;
            }
            if (canalFirst === id) {
                setCanalFirst(null);
                setMapWorkshopNotice(null);
                return;
            }
            const pair: [HexId, HexId] = canalFirst < id ? [canalFirst, id] : [id, canalFirst];
            const exists = record.canals.some(([a, b]) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]));
            const nextCanals = exists
                ? record.canals.filter(([a, b]) => !((a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0])))
                : [...record.canals, pair];
            commit({ ...record, canals: nextCanals });
            setCanalFirst(null);
            setMapWorkshopNotice({ text: exists ? `已移除运河 ${pair[0]} ↔ ${pair[1]}` : `已添加运河 ${pair[0]} ↔ ${pair[1]}` });
            return;
        }

        const ch = brush === "river" ? "~" : CODE_BY_TERRAIN[brush];
        const rowStr = record.rows[h.row];
        if (rowStr[h.col] === ch) return;
        const nextRows = [...record.rows];
        nextRows[h.row] = rowStr.slice(0, h.col) + ch + rowStr.slice(h.col + 1);
        // 若把某格河流改成陆地，自动移除指向它的运河
        const nextCanals = ch !== "~" ? record.canals.filter(([a, b]) => a !== id && b !== id) : record.canals;
        const pushUndo = !isDrag || !strokePushedRef.current;
        strokePushedRef.current = true;
        commit({ ...record, rows: nextRows, canals: nextCanals }, pushUndo);
    };

    const switchSize = (size: MapSize) => {
        if (locked || size === record.size) return;
        const fresh = emptyMapRecord(size, record.name || (size === "small" ? "我的小地图" : "我的大地图"), variant);
        setPresetId("");
        setCanalFirst(null);
        commit({ ...fresh, description: record.description });
        setMapWorkshopNotice({ text: `已切换为${size === "small" ? "小地图（9×10）" : "标准大地图（9×13）"}并载入官方初始格局` });
    };

    const switchVariant = (nextVariant: MapVariant) => {
        if (locked || nextVariant === variant) return;
        setCanalFirst(null);
        if (nextVariant === "base") {
            const hadCanals = record.canals.length > 0;
            if (brush === "canal") setBrush("desert");
            commit({ ...record, variant: "base", canals: [] });
            setMapWorkshopNotice({
                text: hadCanals
                    ? "已切换为基础地图，并清空原有船扩运河（本地试玩将不开启船扩）"
                    : "已切换为基础地图（不含船扩运河，本地试玩将不开启船扩）",
            });
            return;
        }
        commit({ ...record, variant: "ships" });
        setMapWorkshopNotice({ text: "已切换为船扩地图：可使用「运河」画笔配置船扩运河，本地试玩将自动开启船扩" });
    };

    const runGenerate = (keepCurrentRiver: boolean, customSeed?: string) => {
        if (locked) return;
        const useSeed = (customSeed ?? seed).trim() || `aoi-${Math.floor(Math.random() * 100000)}`;
        setSeed(useSeed);
        const res = generateRandomMap({
            size: record.size,
            variant,
            riverMode,
            ...(riverMode === "preset" && presetId ? { presetId } : {}),
            seed: useSeed,
            ...(keepCurrentRiver ? { fixedRiverRows: record.rows, fixedCanals: variant === "ships" ? record.canals : [] } : {}),
            name: record.name.trim() || undefined,
        });
        setCanalFirst(null);
        commit({
            ...res.record,
            name: record.name.trim() && !record.name.startsWith("随机") ? record.name : res.record.name,
            ...(record.description ? { description: record.description } : {}),
        });
        setMapWorkshopNotice({
            text: `${keepCurrentRiver ? "已保留当前河道并重排 7 色" : "已生成随机地图"}（种子：${useSeed}，平衡分 ${res.analysis.balanceScore}，同色相邻 ${res.analysis.sameColorPairs.length}）`,
        });
    };

    const copyToMine = () => {
        const baseName = record.name.replace(/（副本）$/, "").trim() || "未命名地图";
        const copyName = `${baseName.slice(0, 20)}（副本）`;
        const copied: MapRecord = normalizeMapRecord({ ...record, name: copyName });
        setUndoStack([]);
        setRedoStack([]);
        setCanalFirst(null);
        setMapWorkshopDraft({ record: copied, base: null, key: null });
        prevSig.current = `||${mapRecordId(copied)}`;
        setRecord(copied);
        setMapWorkshopNotice({ text: "已复制为新副本，现在可以自由修改并另存为自己的地图" });
    };

    const saveDraft = () => {
        const key = saveMapDraftToList(record, draft.base, draft.key);
        prevSig.current = `${draft.base ?? ""}|${key}|${mapRecordId(record)}`;
        setMapWorkshopNotice({ text: "已保存到本浏览器草稿（在地图工坊首页“草稿”一栏可找到）" });
    };

    const saveToServer = async () => {
        if (account === null) return requireLogin(() => undefined, "登录以后才能保存地图到服务器");
        if (!validation.ok) {
            setMapWorkshopNotice({ text: "地图还有硬性错误未修复，暂时不能保存", problems: validation.errors, bad: true });
            return;
        }
        setBusy(true);
        const reply = await saveCustomMap(record, saved?.id);
        setBusy(false);
        if (!reply.ok) {
            setMapWorkshopNotice({ text: reply.message, problems: reply.problems, bad: true });
            return;
        }
        if (draft.key !== null) deleteMapDrafts([draft.key]);
        setMapWorkshopDraft({ record: reply.data.record, base: reply.data.id, key: null });
        prevSig.current = `${reply.data.id}||${mapRecordId(reply.data.record)}`;
        setRecord(reply.data.record);
        setMapWorkshopNotice({
            text: saved !== undefined
                ? (reply.data.readopt ? "已保存新版（原收录地图经作者修改后已变为“等再收录”，待管理员审核）" : "已更新服务器上的地图")
                : "已保存到服务器！现在可以在地图工坊和开局设置「自制地图」里选用了",
        });
    };

    const toggleAdopt = async () => {
        if (!saved || account?.admin !== true) return;
        setBusy(true);
        const reply = await adoptCustomMap(saved.id, !saved.adopted);
        setBusy(false);
        if (!reply.ok) {
            setMapWorkshopNotice({ text: reply.message, bad: true });
            return;
        }
        setMapWorkshopNotice({ text: reply.data.adopted ? "已收录到社区精选地图" : "已取消收录" });
    };

    const playtest = () => {
        if (!validation.ok) {
            setMapWorkshopNotice({ text: "请先修复红色错误后再试玩", problems: validation.errors, bad: true });
            return;
        }
        const playerCount = record.size === "small" ? 2 : 3;
        const mapDef = mapRecordToDef(record, currentId);
        startLocalGame(
            {
                kind: "new",
                options: {
                    playerCount,
                    mapId: mapDef.id,
                    customMap: mapDef,
                    setupMode: { kind: "sets" },
                    enhanced: true,
                    expansion: true,
                    ships: variant === "ships",
                },
                seed: `地图试玩-${Math.floor(Math.random() * 100000)}`,
                mapWorkshop: { base: draft.base },
            },
            Array.from({ length: playerCount }, (_, i) => `玩家${i + 1}`),
        );
        navigate({ name: "local" });
    };

    const exportJson = () => {
        const blob = new Blob([JSON.stringify({ format: "aoi-map-v1", record: normalizeMapRecord(record) }, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${(record.name || "aoi-map").replace(/[\\/:*?"<>|]/g, "_")}.aoi-map.json`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const importJson = async (file: File | undefined) => {
        if (!file || locked) return;
        try {
            const parsed = JSON.parse(await file.text()) as { format?: string; record?: MapRecord };
            if (!parsed || parsed.format !== "aoi-map-v1" || !parsed.record) {
                setMapWorkshopNotice({ text: "文件格式不对：请导入地图工坊导出的 .aoi-map.json 文件", bad: true });
                return;
            }
            const norm = normalizeMapRecord(parsed.record);
            const v = validateMapRecord(norm);
            if (!v.ok) {
                setMapWorkshopNotice({ text: "导入的地图有硬性错误", problems: v.errors, bad: true });
                return;
            }
            commit(norm);
            setMapWorkshopNotice({ text: `已导入地图“${norm.name}”` });
        } catch {
            setMapWorkshopNotice({ text: "无法解析该 JSON 文件", bad: true });
        }
    };

    const analysis = validation.analysis;
    const scoreClass = analysis === null ? "" : analysis.balanceScore >= 85 ? "is-great" : analysis.balanceScore >= 65 ? "is-ok" : "is-low";

    return (
        <Shell wide>
            <div className="mw-editor">
                <header className="page-head ws-head">
                    <div>
                        <div className="ws-head-left">
                            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => navigate({ name: "workshop", section: "maps" })}>← 地图工坊</button>
                            <h1>{record.name || "未命名地图"}</h1>
                            <span className={`mw-head-badge ${variant === "ships" ? "is-ships" : "is-base"}`}>{MAP_VARIANT_LABEL[variant]}</span>
                        </div>
                        <small className="muted">
                            {saved !== undefined && !changed
                                ? `${saved.adopted ? "已收录" : saved.readopt ? "未收录（改过，等再收录）" : "未收录"} · ${saved.ownerName !== null ? `${saved.ownerName}的` : "内置"}${locked ? " · 只读" : ""}`
                                : saved !== undefined
                                    ? "有改动未保存；保存后会替换为新版"
                                    : "未保存到服务器：可先存为草稿或直接试玩"}
                        </small>
                    </div>
                    <div className="ws-home-buttons">
                        <button type="button" className="ui-btn" onClick={playtest} disabled={!validation.ok}>本地试玩</button>
                        {locked ? (
                            <button type="button" className="ui-btn ui-btn-primary" onClick={copyToMine}>复制并修改</button>
                        ) : (
                            <>
                                {saved !== undefined && (
                                    <button type="button" className="ui-btn" onClick={copyToMine}>复制并修改</button>
                                )}
                                <button type="button" className="ui-btn" onClick={saveDraft}>存草稿</button>
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-primary"
                                    disabled={busy || !writable || !validation.ok || (saved !== undefined && !changed)}
                                    title={!writable ? "服务器当前未开启保存" : undefined}
                                    onClick={() => void saveToServer()}
                                >
                                    {busy ? "保存中…" : saved !== undefined ? "保存新版" : "保存到服务器"}
                                </button>
                            </>
                        )}
                        {saved !== undefined && account?.admin === true && !changed && (
                            <button type="button" className="ui-btn" disabled={busy || !writable} onClick={() => void toggleAdopt()}>
                                {saved.adopted ? "取消收录" : "收录地图"}
                            </button>
                        )}
                        <button type="button" className="ui-btn ui-btn-quiet" onClick={exportJson}>导出</button>
                        {!locked && (
                            <>
                                <button type="button" className="ui-btn ui-btn-quiet" onClick={() => importRef.current?.click()}>导入</button>
                                <input
                                    ref={importRef}
                                    type="file"
                                    accept=".json,application/json"
                                    style={{ display: "none" }}
                                    onChange={(e) => { void importJson(e.target.files?.[0]); e.target.value = ""; }}
                                />
                            </>
                        )}
                    </div>
                </header>

                {notice !== null && (
                    <div className={notice.bad ? "ui-notice ui-notice-error ws-notice" : "ui-notice ws-notice"} role={notice.bad ? "alert" : "status"}>
                        <div>
                            {notice.text}
                            {notice.problems !== undefined && <ul>{notice.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                        </div>
                        <button type="button" onClick={() => setMapWorkshopNotice(null)} aria-label="关闭提示">×</button>
                    </div>
                )}

                <div className="mw-workspace">
                    {/* 左侧主画布区：画笔工具栏 + 交互 SVG 地图 */}
                    <section className="ui-panel ui-pad mw-canvas-pane">
                        <div className="mw-toolbar">
                            <div className="mw-brushes" role="radiogroup" aria-label="地图画笔">
                                {TERRAIN_WHEEL.map((t) => (
                                    <button
                                        key={t}
                                        type="button"
                                        role="radio"
                                        aria-checked={brush === t}
                                        className={`mw-brush${brush === t ? " is-on" : ""}`}
                                        disabled={locked}
                                        onClick={() => { setBrush(t); setCanalFirst(null); }}
                                        title={`绘制 ${TERRAIN_NAME[t]}`}
                                    >
                                        <i className="mw-swatch" style={{ background: TERRAIN_COLOR[t] }} aria-hidden />
                                        <span>{TERRAIN_NAME[t]}</span>
                                        {analysis && <small className="num">{analysis.terrainCounts[t]}</small>}
                                    </button>
                                ))}
                                <button
                                    type="button"
                                    role="radio"
                                    aria-checked={brush === "river"}
                                    className={`mw-brush${brush === "river" ? " is-on" : ""}`}
                                    disabled={locked}
                                    onClick={() => { setBrush("river"); setCanalFirst(null); }}
                                    title="绘制河流格"
                                >
                                    <i className="mw-swatch mw-swatch-river" aria-hidden />
                                    <span>河流</span>
                                    {analysis && <small className="num">{analysis.riverCount}</small>}
                                </button>
                                {variant === "ships" && (
                                    <button
                                        type="button"
                                        role="radio"
                                        aria-checked={brush === "canal"}
                                        className={`mw-brush${brush === "canal" ? " is-on" : ""}`}
                                        disabled={locked}
                                        onClick={() => { setBrush("canal"); setCanalFirst(null); }}
                                        title="船扩运河：依次点两个河流格添加/移除运河连接"
                                    >
                                        <i className="mw-swatch mw-swatch-canal" aria-hidden />
                                        <span>运河</span>
                                        <small className="num">{record.canals.length}</small>
                                    </button>
                                )}
                            </div>

                            <div className="mw-tools-right">
                                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={locked || undoStack.length === 0} onClick={undo}>撤销</button>
                                <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={locked || redoStack.length === 0} onClick={redo}>重做</button>
                                <button
                                    type="button"
                                    className={`ui-btn ui-btn-sm mw-touch-only${canvasZoomed ? " ui-btn-primary" : " ui-btn-quiet"}`}
                                    onClick={() => setCanvasZoomed((z) => !z)}
                                >
                                    {canvasZoomed ? "适屏" : "放大"}
                                </button>
                                {!locked && (
                                    <button
                                        type="button"
                                        className={`ui-btn ui-btn-sm mw-touch-only${touchDrag ? " ui-btn-primary" : " ui-btn-quiet"}`}
                                        onClick={() => setTouchDrag((d) => !d)}
                                    >
                                        {touchDrag ? "连涂中" : "连涂"}
                                    </button>
                                )}
                                <label className="mw-toggle">
                                    <input type="checkbox" checked={textured} onChange={(e) => setTextured(e.target.checked)} />
                                    <span>地形贴图</span>
                                </label>
                                <label className="mw-toggle">
                                    <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
                                    <span>坐标</span>
                                </label>
                                <label className="mw-toggle">
                                    <input type="checkbox" checked={showBridges} onChange={(e) => setShowBridges(e.target.checked)} />
                                    <span>架桥点</span>
                                </label>
                                <label className="mw-toggle">
                                    <input type="checkbox" checked={showIssues} onChange={(e) => setShowIssues(e.target.checked)} />
                                    <span>问题高亮</span>
                                </label>
                            </div>
                        </div>

                        <div className={canvasZoomed ? "mw-canvas-wrap is-zoomed" : "mw-canvas-wrap"}>
                            <MapPreviewSvg
                                def={def}
                                textured={textured}
                                riverTone="board"
                                showLabels={showLabels}
                                analysis={analysis}
                                showBridges={showBridges}
                                showIssues={showIssues}
                                canalFirst={canalFirst}
                                touchDrag={touchDrag}
                                onHexDown={locked ? undefined : (id) => paintHex(id, false)}
                                onHexEnter={locked ? undefined : (id) => paintHex(id, true)}
                                className="mw-canvas-svg"
                            />
                        </div>
                        <p className="muted mw-canvas-tip">
                            {locked
                                ? "只读预览模式：点上方「复制并修改」可另存为你的地图自由编辑。"
                                : brush === "canal"
                                    ? "运河模式：依次点击两格河流建立/取消船扩运河（开启船扩时帆船在两端 1 步直达）。"
                                    : touchDrag
                                        ? "连涂模式：手指在地图上滑动可连续涂色；点「连涂中」切回点按（可滑动页面/平移画布）。"
                                        : canvasZoomed
                                            ? "放大模式：单指滑动可左右平移画布，轻点六边形即可精准涂色；点「适屏」恢复整图。"
                                            : "提示：点击或拖拽绘制地形与河流（手机端点「放大」更易点选，点「连涂」可滑动连涂）；手绘河道后可点「仅重排 7 色」自动平衡着色。"}
                        </p>
                    </section>

                    {/* 右侧控制栏：基本信息 + 随机生成器 + 平衡体检报告 */}
                    <aside className="mw-side">
                        <section className="ui-panel ui-pad mw-box">
                            <h2 className="panel-heading">基本信息</h2>
                            <label className="field">
                                <span>地图名称</span>
                                <input
                                    className="field-input"
                                    value={record.name}
                                    maxLength={24}
                                    disabled={locked}
                                    placeholder="最多 24 个字"
                                    onChange={(e) => commit({ ...record, name: e.target.value }, false)}
                                />
                            </label>
                            <div className="field">
                                <span>地图类型</span>
                                <div className="ui-seg" role="radiogroup" aria-label="地图类型">
                                    <button
                                        type="button" role="radio" aria-checked={variant === "base"}
                                        className={variant === "base" ? "on" : undefined}
                                        disabled={locked}
                                        title="常规基础 / 过去与未来 / 拆城扩对局用地图，不含船扩运河"
                                        onClick={() => switchVariant("base")}
                                    >
                                        基础地图
                                    </button>
                                    <button
                                        type="button" role="radio" aria-checked={variant === "ships"}
                                        className={variant === "ships" ? "on" : undefined}
                                        disabled={locked}
                                        title="船扩对局专用地图，支持配置船扩运河，试玩自动开启船扩"
                                        onClick={() => switchVariant("ships")}
                                    >
                                        船扩地图
                                    </button>
                                </div>
                            </div>
                            <div className="field">
                                <span>版图规格（与官方桌面画布对齐）</span>
                                <div className="ui-seg" role="radiogroup" aria-label="地图规格">
                                    <button type="button" role="radio" aria-checked={record.size === "base"} className={record.size === "base" ? "on" : undefined} disabled={locked} onClick={() => switchSize("base")}>
                                        标准大地图 9×13
                                    </button>
                                    <button type="button" role="radio" aria-checked={record.size === "small"} className={record.size === "small" ? "on" : undefined} disabled={locked} onClick={() => switchSize("small")}>
                                        小地图 9×10
                                    </button>
                                </div>
                            </div>
                            <label className="field">
                                <span>地图说明（选填）</span>
                                <textarea
                                    className="field-input mw-desc"
                                    rows={2}
                                    maxLength={200}
                                    disabled={locked}
                                    placeholder="介绍一下河道特点、适合人数或策略风味…"
                                    value={record.description ?? ""}
                                    onChange={(e) => commit({ ...record, description: e.target.value }, false)}
                                />
                            </label>
                            {!locked && (
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-sm ui-btn-quiet"
                                    onClick={() => commit({ ...emptyMapRecord(record.size, record.name || "官方复位", variant), description: record.description })}
                                >
                                    {variant === "ships" ? "重置为官方船扩图" : "重置为官方基础图"}
                                </button>
                            )}
                        </section>

                        {!locked && (
                            <section className="ui-panel ui-pad mw-box">
                                <h2 className="panel-heading">BGA 风格随机生成器</h2>
                                <div className="field">
                                    <span>河道模式</span>
                                    <div className="ui-seg" role="radiogroup" aria-label="河道模式">
                                        {RIVER_MODES.map((m) => (
                                            <button
                                                key={m.id}
                                                type="button"
                                                role="radio"
                                                aria-checked={riverMode === m.id}
                                                className={riverMode === m.id ? "on" : undefined}
                                                title={m.hint}
                                                onClick={() => setRiverMode(m.id)}
                                            >
                                                {m.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                {riverMode === "preset" && (
                                    <label className="field">
                                        <span>河道模板</span>
                                        <select className="field-input" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                                            <option value="">按种子随机挑选</option>
                                            {presets.map((p) => (
                                                <option key={p.id} value={p.id}>{p.name}</option>
                                            ))}
                                        </select>
                                    </label>
                                )}
                                <label className="field">
                                    <span>随机种子</span>
                                    <div className="mw-seed-row">
                                        <input
                                            className="field-input"
                                            value={seed}
                                            maxLength={40}
                                            onChange={(e) => setSeed(e.target.value)}
                                        />
                                        <button
                                            type="button"
                                            className="ui-btn ui-btn-sm"
                                            title="换一个随机种子并立即生成"
                                            onClick={() => runGenerate(false, `aoi-${Math.floor(Math.random() * 100000)}`)}
                                        >
                                            换种生成
                                        </button>
                                    </div>
                                </label>
                                <div className="mw-gen-actions">
                                    <button type="button" className="ui-btn ui-btn-primary" onClick={() => runGenerate(false)}>按当前种子生成</button>
                                    <button
                                        type="button"
                                        className="ui-btn"
                                        title="保持画布上当前的河流与陆地形状不动，只用模拟退火重新平衡 7 色地形"
                                        onClick={() => runGenerate(true, `color-${Math.floor(Math.random() * 100000)}`)}
                                    >
                                        仅重排 7 色
                                    </button>
                                </div>
                            </section>
                        )}

                        <section className="ui-panel ui-pad mw-box">
                            <div className="mw-score-head">
                                <h2 className="panel-heading">平衡体检报告</h2>
                                {analysis && <span className={`mw-score-pill ${scoreClass}`}>平衡分 {analysis.balanceScore}</span>}
                            </div>

                            {analysis && (
                                <>
                                    <dl className="mw-metrics">
                                        <div><dt>陆地 / 河流</dt><dd className="num">{analysis.landCount} / {analysis.riverCount}</dd></div>
                                        <div><dt>河流连通段</dt><dd className="num">{analysis.riverComponents.length}</dd></div>
                                        <div><dt>同色相邻</dt><dd className="num">{analysis.sameColorPairs.length}</dd></div>
                                        <div><dt>合法架桥点</dt><dd className="num">{analysis.bridgePairs.length}</dd></div>
                                        <div><dt>无 1 铲孤立</dt><dd className="num">{analysis.no1SpadeHexes.length}</dd></div>
                                        <div><dt>大陆岛屿</dt><dd className="num">{analysis.landIslands.map((c) => c.length).join(" / ")}</dd></div>
                                    </dl>

                                    <div className="mw-terrain-bars">
                                        {TERRAIN_WHEEL.map((t) => (
                                            <div key={t} className="mw-tbar" title={`${TERRAIN_NAME[t]}：共 ${analysis.terrainCounts[t]} 格，其中临河 ${analysis.riverAdjByTerrain[t]} 格，边缘 ${analysis.edgeByTerrain[t]} 格`}>
                                                <i className="mw-swatch" style={{ background: TERRAIN_COLOR[t] }} aria-hidden />
                                                <span className="mw-tbar-name">{TERRAIN_NAME[t]}</span>
                                                <span className="mw-tbar-num num">{analysis.terrainCounts[t]}</span>
                                                <small className="muted num">河{analysis.riverAdjByTerrain[t]}</small>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}

                            {validation.errors.length > 0 && (
                                <div className="mw-check-list is-error">
                                    <strong>硬性错误（需修复后才可保存/试玩）：</strong>
                                    <ul>{validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
                                </div>
                            )}
                            {validation.warnings.length > 0 && (
                                <div className="mw-check-list is-warn">
                                    <strong>平衡建议（允许保存，供微调参考）：</strong>
                                    <ul>{validation.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                                </div>
                            )}
                            {validation.ok && validation.warnings.length === 0 && (
                                <p className="mw-check-ok">✓ 全部硬性校验与 BGA 平衡规范均已通过！</p>
                            )}

                            {variant === "ships" && (
                                <div className="mw-canals">
                                    <small className="muted">船扩运河（{record.canals.length}）</small>
                                    {record.canals.length === 0 ? (
                                        <small className="muted">暂未配置运河；选用左侧「运河」画笔依次点两格河流即可添加</small>
                                    ) : (
                                        <div className="mw-canal-chips">
                                            {record.canals.map(([a, b], i) => (
                                                <span key={`${a}-${b}`} className="mw-canal-chip">
                                                    {a} ↔ {b}
                                                    {!locked && (
                                                        <button
                                                            type="button"
                                                            aria-label={`删除运河 ${a}-${b}`}
                                                            onClick={() => commit({ ...record, canals: record.canals.filter((_, k) => k !== i) })}
                                                        >
                                                            ×
                                                        </button>
                                                    )}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </section>
                    </aside>
                </div>
            </div>
        </Shell>
    );
}
