# @aoi/bot：电脑玩家和评测台

计划见《实现计划-M9-AI电脑》。这个包只依赖引擎；后端从 M9-3 起依赖它。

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

扩展、两套 DIY、仓库里的民间派系、别的人数和开局方式。看会不会卡住、报错。

## 目录

| 位置 | 放什么 |
|---|---|
| `src/player.ts` | 电脑的统一写法 `{ name, description, pick }`；随机电脑 |
| `src/players.ts` | 能拿来对打的电脑，按名字登记 |
| `src/random.ts` | 按名字取一串随机数 |
| `src/arena/` | 打一局、配对、下结论、写报告。只有计算 |
| `scripts/` | 在 Mac 上跑的：对打、冒烟测试 |
| `test/` | 普通测试，进 `npm test` |
| `runs/` | 跑出来的结果，不进 git |
