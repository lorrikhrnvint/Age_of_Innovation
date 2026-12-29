// 开局设置：人数（只有本地试玩要选，联机看房间里几个人）、地图、开局方式（轮抽可以选逆序）、派系规则、允许旁观（只有联机房间有）。
// 联机房间的房主、本地试玩的开始页都用这一块。
// 选项旁边不写说明：每个选项是什么意思，都放在"开局设置说明"弹窗里（SetupHelp，放在"开局设置"标题旁边）
import { useEffect, useRef, useState } from "react";
import type { SetupMode } from "@aoi/engine/aoi";
import type { StartMode } from "../net.ts";
import { FactionRulesField, rulesHelp, type FactionRules, type FactionShortage, type HelpSection } from "../aoi/FactionRulesField.tsx";

export type { HelpSection };

/** 地图：版图的正反两面（编号和引擎 MAPS 里的一样） */
export type MapChoice = "aoi-base" | "aoi-small";
const MAP_CHOICES: { id: MapChoice; name: string; text: string }[] = [
    { id: "aoi-base", name: "基础地图", text: "版图 3~5 人那一面，81 个陆地格" },
    { id: "aoi-small", name: "小地图", text: "版图 1~3 人那一面，59 个陆地格，人少时更挤" },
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
        { title: "地图", items: MAP_CHOICES },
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

export function GameSetupForm({ mapId, onMap, mode, onMode, reverse, onReverse, customSetup, onCustomSetup, rules, onRules, shortage, playerCount, onPlayerCount, minPlayerCount = 2, allowSpectate, onAllowSpectate, timeoutReminder, onTimeoutReminder, timeoutMinutes, onTimeoutMinutes, disableSmallMap, smallMapDisabledReason, onReset, isDefault }: Props) {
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
                <div className="ui-seg" role="radiogroup" aria-label="地图">
                    {MAP_CHOICES.map((m) => {
                        const blocked = m.id === "aoi-small" && disableSmallMap === true;
                        return (
                            <button
                                key={m.id} type="button" role="radio" aria-checked={mapId === m.id}
                                className={mapId === m.id ? "on" : undefined} disabled={blocked}
                                title={blocked ? smallMapDisabledReason : m.text}
                                onClick={() => { if (!blocked) onMap(m.id); }}
                            >
                                {m.name}
                            </button>
                        );
                    })}
                </div>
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
