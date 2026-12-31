// 创意工坊首页（#/workshop）：聚合「派系工坊」与「地图工坊」两大创作入口。
import "./workshop.css";
import { useEffect } from "react";
import { Shell } from "../../app/Shell.tsx";
import { useAccount } from "../../app/account.ts";
import { navigate } from "../../app/router.ts";
import { loadCustomFactions, useCustomFactions } from "../../aoi/customFactions.ts";
import { loadCustomMaps, useCustomMaps } from "../../aoi/customMaps.ts";
import { assetUrl } from "../../aoi/assets.ts";
import { draftsOf, useWorkshopDraft } from "./draft.ts";
import { mapDraftsOf, useMapWorkshopDraft } from "./maps/mapDraft.ts";

/** 派系工坊入口展示的官方种族方形版图（5×2 排列） */
const SHOWCASE_FACTIONS: readonly string[] = [
    "inventors", "navigators", "felines", "moles", "monks",
    "lizards", "philosophers", "goblins", "aristocrats", "futurists",
];

export function CreativeWorkshopHome() {
    const account = useAccount((s) => s.account);
    const { entries: factions, loaded: factionsLoaded } = useCustomFactions();
    const { entries: maps, loaded: mapsLoaded } = useCustomMaps();
    const factionDrafts = draftsOf(useWorkshopDraft((s) => s.drafts), account?.id ?? null);
    const mapDrafts = mapDraftsOf(useMapWorkshopDraft((s) => s.drafts), account?.id ?? null);

    useEffect(() => {
        void loadCustomFactions();
        void loadCustomMaps();
    }, []);

    const adoptedFactions = factions.filter((f) => f.adopted).length;
    const myFactions = account ? factions.filter((f) => f.owner === account.id).length : 0;
    const adoptedMaps = maps.filter((m) => m.adopted).length;
    const myMaps = account ? maps.filter((m) => m.owner === account.id).length : 0;

    return (
        <Shell wide>
            <div className="cw-hub">
                <header className="page-head cw-head">
                    <div>
                        <span className="ui-kicker">玩家共创 · DIY</span>
                        <h1>创意工坊</h1>
                        <p className="muted">在这里创作与分享《大创造时代》的民间派系与自定义版图，所有作品均可一键本地试玩或带入联机房间。</p>
                    </div>
                </header>

                <div className="cw-grid">
                    <button
                        type="button"
                        className="ui-panel cw-entry"
                        onClick={() => navigate({ name: "workshop", section: "factions" })}
                    >
                        <div className="cw-entry-visual cw-entry-factions" aria-hidden>
                            <div className="cw-faction-mosaic">
                                {SHOWCASE_FACTIONS.map((id) => (
                                    <span
                                        key={id}
                                        className="cw-faction-tile"
                                        style={{ backgroundImage: `url(${assetUrl("faction", id)})` }}
                                    />
                                ))}
                            </div>
                            <span className="cw-entry-badge">派系 DIY</span>
                        </div>
                        <div className="cw-entry-body">
                            <h2>派系工坊</h2>
                            <p className="muted">
                                自由组合能力积木、定制初始资源与开局变体、上传并裁剪派系板图，还支持编写与试跑自定义能力代码，经自检后即可收录进联机池。
                            </p>
                            <div className="cw-entry-stats">
                                <span>{factionsLoaded ? `已收录 ${adoptedFactions} 个` : "读取中…"}</span>
                                {factionsLoaded && <span>我的 {myFactions} 个</span>}
                                {factionDrafts.length > 0 && <span>草稿 {factionDrafts.length} 份</span>}
                            </div>
                            <span className="cw-entry-cta">进入派系工坊 →</span>
                        </div>
                    </button>

                    <button
                        type="button"
                        className="ui-panel cw-entry"
                        onClick={() => navigate({ name: "workshop", section: "maps" })}
                    >
                        <div className="cw-entry-visual cw-entry-maps" aria-hidden>
                            <img
                                className="cw-entry-map-img"
                                src={assetUrl("board", "map")}
                                alt=""
                                decoding="async"
                            />
                            <span className="cw-entry-badge">版图 DIY · 随机生成</span>
                        </div>
                        <div className="cw-entry-body">
                            <h2>地图工坊</h2>
                            <p className="muted">
                                参考 BGA《神秘大地》平衡算法随机生成大创版图（支持官方河道、精选河网与完全随机河道），也可手绘地形、河道与船扩运河，实时查看平衡体检报告。
                            </p>
                            <div className="cw-entry-stats">
                                <span>{mapsLoaded ? `已收录 ${adoptedMaps} 张` : "读取中…"}</span>
                                {mapsLoaded && <span>我的 {myMaps} 张</span>}
                                {mapDrafts.length > 0 && <span>草稿 {mapDrafts.length} 份</span>}
                            </div>
                            <span className="cw-entry-cta">进入地图工坊 →</span>
                        </div>
                    </button>
                </div>
            </div>
        </Shell>
    );
}
