// 输出真实纯基础 4p 逆序蛇形轮抽局的 DraftNet / PlacementNet / AoI-Value 前向基准值（供 test_nn_base_equivalence.py 校验 C++20 推理一致性）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyMove, createGame, getLegalMoves } from "@aoi/engine/aoi";
import { encodeAoiValue, toAoiValueBoard } from "../../packages/bot/src/aoiValue/index.ts";
import { compileAoiValueModels, predictAoiValue, type RawAoiValueModel } from "../../packages/bot/src/aoiValue/predict.ts";
import { extractDraftFeatures } from "../../packages/bot/src/features/draftFeatures.ts";
import { extractPlaceFeatures } from "../../packages/bot/src/features/placeFeatures.ts";
import { CompiledMlp, type NeuralBundleSpec } from "../../packages/bot/src/model/nnMath.ts";
import { canonicalMoveSignature } from "./schema.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

const aoiRaw = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "packages/bot/src/weights/aoiValue.json"), "utf8"),
) as RawAoiValueModel[];
const bgaRaw = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "packages/bot/src/weights/bgaNeural.json"), "utf8"),
) as NeuralBundleSpec;

const aoiModels = compileAoiValueModels(aoiRaw);
const draftMlp = new CompiledMlp(bgaRaw.draftNet!);
const placeMlp = new CompiledMlp(bgaRaw.placementNet!);

let s = createGame(
    {
        playerCount: 4,
        mapId: "aoi-base",
        setupMode: { kind: "draft", order: "reverseSnake" },
        enhanced: true,
        expansion: false,
        ships: false,
        diyBalance: false,
        diyTiles: false,
    },
    "eq-seed-42",
);

const seat0 = s.pending[0].seat;
const leg0 = getLegalMoves(s, seat0);
const dSig = canonicalMoveSignature(s, leg0[0]);
const dScore = draftMlp.forward(extractDraftFeatures(s, seat0, leg0[0]))[0];

const hist: Array<{ seat: number; sig: string }> = [];
while (s.pending.length > 0 && s.pending[0].kind === "draftPick") {
    const st = s.pending[0].seat;
    const mv = getLegalMoves(s, st)[0];
    hist.push({ seat: st, sig: canonicalMoveSignature(s, mv) });
    s = applyMove(s, st, mv).state;
}

const seatP = s.pending[0].seat;
const pMv = getLegalMoves(s, seatP)[0];
const pSig = canonicalMoveSignature(s, pMv);
const pScore = placeMlp.forward(extractPlaceFeatures(s, seatP, pMv))[0];

while (s.phase !== "actions") {
    const st = s.pending[0].seat;
    const mv = getLegalMoves(s, st)[0];
    hist.push({ seat: st, sig: canonicalMoveSignature(s, mv) });
    s = applyMove(s, st, mv).state;
}

const board = toAoiValueBoard(s)!;
const enc = encodeAoiValue(board, 0);
const vPred = predictAoiValue(enc, aoiModels);

console.log(
    JSON.stringify({
        draftSeat: seat0,
        draftSig: dSig,
        draftScore: dScore,
        placeSeat: seatP,
        placeSig: pSig,
        placeScore: pScore,
        hist,
        valRound: enc.round,
        valVp: enc.vp,
        valPred: vPred,
    }),
);
