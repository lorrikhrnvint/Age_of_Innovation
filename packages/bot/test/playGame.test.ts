// 真打几局：能打完、同一个种子结果一样、开局只看种子、电脑走错了会记下来
import { describe, expect, it } from "vitest";
import type { Move } from "@aoi/engine/aoi";
import { optionsOf, playGame, playSeed, randomPlayer, DEFAULT_CONFIG, type MatchConfig, type Player } from "../src/index.ts";

const config: MatchConfig = { ...DEFAULT_CONFIG, a: "random", b: "random", players: 2 };
const options = optionsOf(config);
const two = [randomPlayer, randomPlayer];

describe("打一局", () => {
    it("两个随机电脑能打完，每人一个终局分", () => {
        const r = playGame({ options, seed: 1, lineup: two });
        expect(r.error).toBeUndefined();
        expect(r.scores).toHaveLength(2);
        expect(r.steps).toBeGreaterThan(100);
        expect(r.factions).toHaveLength(2);
    });

    it("同一个种子、同一局，打两遍一模一样", () => {
        expect(playGame({ options, seed: 2, lineup: two })).toEqual(playGame({ options, seed: 2, lineup: two }));
    });

    it("同一个种子换一局（game 不同）：开局一样（派系一样），之后各走各的", () => {
        const x = playGame({ options, seed: 3, game: 0, lineup: two });
        const y = playGame({ options, seed: 3, game: 1, lineup: two });
        expect(y.factions).toEqual(x.factions);
        expect(y).not.toEqual(x);
    });

    it("电脑走了一条引擎不认的指令：不抛出去，记在结果里", () => {
        const cheat: Player = {
            name: "cheat", description: "测试用",
            pick: (state, seat, moves, random) =>
                state.phase === "actions" ? ({ t: "advanceTrack", track: "sailing" } as Move) : randomPlayer.pick(state, seat, moves, random),
        };
        const r = playGame({ options, seed: 4, lineup: [cheat, cheat] });
        expect(r.scores).toBeNull();
        expect(r.error).toContain("cheat");
        expect(r.error).toContain("引擎不认");
    });

    it("一个种子按配对打完：2 人局 2 局", () => {
        const rec = playSeed(config, 5);
        expect(rec.results).toHaveLength(2);
        expect(rec.results[0].factions).toEqual(rec.results[1].factions);
    });
});
