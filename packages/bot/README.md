# @aoi/bot：电脑玩家和评测台

计划见《实现计划-M9-AI电脑》。这个包只依赖引擎；后端从 M9-3 起依赖它。

## 有哪些电脑

| 名字 | 是什么 |
|---|---|
| `random` | 随机电脑（引擎的 `pickRandomMove`，线上现在用的那个） |
| `onePly` | 看 1 步的 AI 电脑，手写权重（M9-2）。每条能走的指令试走一下、打分、挑最高的 |
| `onePlyBp` | 同上，开局按 BP 数据选（M9-4）。要先有 BP 数据（`python3 tools/assets/make_bp_data.py`），评测脚本读到了才登记 |
| `turnAhead` | 看完整个回合的 AI 电脑（M9-6）：每个候选一直走到回合结束再打分；资源差一点的主行动配一套最省的转换补上；最后一轮 pass 前把剩余资源换成分 |
| `turnAheadBp` | 同上，开局按 BP 数据选。线上房间的"AI"用的就是它（没有 BP 数据时用 `turnAhead`） |
| `turnAheadPlus` | 看完整个回合，权重是调出来的（M9-7，`src/weights/officialEnhancedTuned.json`） |
| `turnAheadPlusBp` | 同上，开局按 BP 数据选。线上房间的"AI+"用的就是它（没有 BP 数据时用 `turnAheadPlus`） |

评估函数在 `src/evaluate/`，权重在 `src/weights/officialEnhanced.json`。

线上房间里的"AI"用的是 `src/players.ts` 的 `SERVER_AI` 和 `serverAi`（`turnAhead`），"AI+"用的是 `SERVER_AI_PLUS` 和 `serverAiPlus`（`turnAheadPlus`）；有 BP 数据时开局按 BP 选。

## AI 一步想多久

```bash
npm run speed -w packages/bot                                          # Mac 上（-- --ai onePly 量别的电脑）
cd /srv/aoi/current && node --import tsx packages/bot/scripts/speed.ts   # 服务器上
```

## 两种电脑对打

```bash
npm run match -w packages/bot -- --list                                   # 有哪些电脑
npm run match -w packages/bot -- --a random --b random --players 2 --seeds 400
npm run match -w packages/bot -- --a random --b random --players 4 --seeds 200
```

- 每个种子换座位打几局（2 人局 2 局，N 人局 2N 局），开局阶段只看种子，两边一样。
- 结果在 `runs/<名字>/`（不进 git）：`report.md` 给人看，`summary.json` 给脚本看，`records.jsonl` 是每个种子的原始结果。
- 中途停了，再跑同一条命令接着跑。`--seeds` 改大了也接着跑。
- 结论只有三种：更强、更弱、没定论。按分差下结论，另外列出"占第一名的份额"。
- 别的参数：`--from`、`--setup sets|draft|draftAll`、`--no-enhanced`、`--expansion`、`--jobs`、`--name`，见 `scripts/match.ts` 开头。

## 冒烟测试

```bash
npm run smoke -w packages/bot                 # 主配置以外的内容各跑 10 局
npm run smoke -w packages/bot -- --games 30
```

扩展、两套 DIY、仓库里的民间派系、别的人数和开局方式。每局一个座位坐 AI 电脑（`--ai`，默认线上用的那个），看会不会卡住、报错，AI 的平均分是不是不比随机电脑低。

## 调权重（M9-7）

```bash
python3 -m venv packages/bot/train/.venv                       # 只要装一次
packages/bot/train/.venv/bin/pip install cma numpy
packages/bot/train/.venv/bin/python packages/bot/train/tune.py --name t1
```

用 CMA-ES 在手写权重上调 30 个系数（`src/tune/params.ts`），每代十几组、每组和手写权重的 AI 电脑（四分之一是随机电脑）打 16 个种子；跑满 50 代以后在没用过的种子上和手写的比。中途停了再跑同一条命令接着跑，`--gens` 可以改大。结果和报告在 `runs/tune/<名字>/`，说明见 `train/tune.py` 开头。

拿调出来的权重单独对比：`AOI_TUNED_WEIGHTS=<权重文件> npm run match -w packages/bot -- --a turnAheadTuned --b turnAhead ...`（`scripts/weightsFile.ts`）。

## 目录

| 位置 | 放什么 |
|---|---|
| `src/player.ts` | 电脑的统一写法 `{ name, description, pick }`；随机电脑 |
| `src/players.ts` | 能拿来对打的电脑，按名字登记 |
| `src/random.ts` | 按名字取一串随机数 |
| `src/evaluate/` | 评估函数：已经到手的、每轮都会再来的、潜力，和别人比 |
| `src/search/` | 挑一步：看 1 步（`onePly.ts`）；走完回合（`turn.ts`）；缺什么补什么（`convertPlan.ts`）；看完整个回合的电脑（`turnAhead.ts`） |
| `src/weights/` | 权重文件 |
| `src/tune/` | 调权重：调哪些系数、给一组权重打分 |
| `train/` | Python：调权重（`tune.py`）。虚拟环境 `.venv` 不进 git |
| `src/arena/` | 打一局、配对、下结论、写报告。只有计算 |
| `scripts/` | 在 Mac 上跑的：对打、冒烟测试 |
| `test/` | 普通测试，进 `npm test` |
| `runs/` | 跑出来的结果，不进 git |
