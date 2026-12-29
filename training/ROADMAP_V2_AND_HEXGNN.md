# 革新纪元（Age of Innovation）NN-Exp 价值网络演进计划（V2.1 蒸馏 → Hex-GNN 架构升级）

> **分支纪律**：所有 `NN-Exp` 相关代码、权重与训练文档均保留在 **`feat/past-future-ai`** 分支，暂不合并至 `main`（`main` 保持与 `origin/main` 严格对齐）。

---

## 0. 当前基线（V1 线上可用版）

- **当前线上冠军权重**：`packages/bot/src/weights/aoiExpChampion.bin`（Stage 2 Iter 35，`resGateBase=0.05`，`resScaleExp=0.35`，约 2.0 MB）。
- **线上推理架构**：独立常驻异步 C++20 子进程 `packages/bot/native/aoi_exp_worker`（默认 `Gumbel-64`，`AOI_NN_EXP_MODE=gumbel32|gumbel64|gumbel128` 可配），实测 Node.js 端到端均值 **23.47ms**（P50 2.67ms，P95 84.66ms），不阻塞事件循环，并具备纯 TypeScript 无缝回退。
- **固定评测基准（Benchmark）**：4 人局 / `aoi-base` 地图 / 逆序蛇形标准轮抽 (`reverseSnake`) / 官方强化包常开 (`enhanced=true`) / 船扩关 (`ships=false`) / DIY 与民间派系关 (`diy=false`)。
- **V1 实测基准成绩**：

| 评测维度 | `Gumbel-64` vs `NN-Base` | 纯 `one_turn` vs `NN-Base` |
| :--- | :---: | :---: |
| **《过去与未来》扩展局** | **`+13.00 ± 3.90 VP`**（WinShare 30.9%，均分 156.76，6/6 扩展派系全正） | `+5.64 ± 4.85 VP` |
| **纯基础防遗忘局** | **`+11.74 ± 3.53 VP`**（WinShare 29.5%，均分 173.52，11/11 基础派系全正） | `+1.28 ± 3.39 VP` |

> **关键对照组结论**：仅给原版 `AoI-Value` 裸接 `Gumbel-64`（无训练后的 `ActionPriorMLP` 与 `ResTower`）在基础局几乎零增益（`+0.25 ± 5.98 VP`），而 `NN-Exp-G64` 同深度单挑 `AoIValue-G64` 净胜 **`+14.41 VP`（基础）/ `+6.59 VP`（扩展）**——证明“更强的盘面价值网络 + 动作先验网络”是 Gumbel 搜索发挥威力的核心放大器。

---

## 1. 第一阶段：V2.1 `Q_root` 价值蒸馏 + 温和放开基础残差（当前阶段）

### 1.1 为什么做 `Q_root` 蒸馏？（核心作用与上限）

一句话：**把“离线花大算力深搜出来的远见 (`Q_root`)”，压缩进“只需 0.025 毫秒的直觉打分 (价值网络)”里，制造 AlphaZero / KataGo 式的滚雪球正循环。**

1. **去噪、加速收敛**：4 人桌游终局分受对手随机卡位与后续轮次影响方差极大；`Q_root` 是 `Gumbel-128` 推演 128 条分支（含跨轮收入、学科奖励、对手应对）后的低方差期望分，混入训练目标能显著降低梯度噪声。
2. **滚雪球飞轮效应**：线上 `Gumbel-64` 搜到叶子节点时依赖价值网络的瞬间打分；当价值网络吸收了上一代 `Gumbel-128` 的深搜经验后，下一代同样只花 64 次模拟的搜索相当于“站在深搜肩膀上再往前看”，有效视野从 2 步拉长到 3–4 步。
3. **线上零额外延迟**：不改网络结构、不增一微秒线上耗时，热替换同一个 2 MB `.bin` 即可提分。
4. **明确上限**：蒸馏只能榨干当前 **512 维手工汇总特征**的潜力（轮次节奏、宫殿时机、解锁与时间旅行估值、基础/扩展双均衡），无法让网络凭空看见 81 格具体地图卡位——后者留给第二阶段的 **Hex-GNN**。

### 1.2 实验复盘与已验证的 V2.1 健康配方（commit `8b8c083`）

先前的 V2.0 本地 40 轮试跑暴露了 3 个问题（双重自举漂移、重复/mid-turn 快照导致 `TD(λ)` 过快衰减、`resGateBase` 从 `0.05` 暴力 6 倍跳到 `0.30` 且去掉了人类棋谱），现已在 **V2.1** 中全部修复并通过本地 15 轮验证：

| 参数 / 机制 | 失败的 V2.0 | 已验证健康的 V2.1（commit `8b8c083`） |
| :--- | :--- | :--- |
| 价值目标 (`gumbel_mcts.cpp`) | `v_boot=Q_root` + `0.50 Q_root + 0.50 TD(λ)`（~85% 自举漂移） | `v_boot=v_net` 锚定终局，**`0.80 TD(λ) + 0.20 Q_root`**（KataGo 配比） |
| 快照采样 (`gumbel_mcts.cpp`) | 额外 push 重复/mid-turn 快照 | 仅附着到干净的回合间快照（`!st.turn.active`），零分布漂移 |
| 基础残差门控 (`resGateBase`) | `0.30`（6 倍骤跳） | **`0.15`**（温和 3 倍放开） |
| 基础锚定正则 (`baseAnchorW`) | `0.05` | **`0.20`**（允许超越原版，防止漂移） |
| 人类棋谱锚点 (`cold_start.bin`) | 关闭 (`""`) | **保留 800 局真人扩展棋谱** |
| 学习率 (`lr`) | `2e-4` | **`8e-5`**（精调档） |
| 本地 400 局纯 `one_turn` 实测 | 扩展 `+1.45` / 基础 `-0.67` (**FAIL**) | 仅 15 轮已达 **扩展 `+2.81` (27.4% 胜) / 基础 `+1.11` (PASS)**，`loss: 27.03→7.46` 仍在陡降，且 `G64` 已领先旧版 V1 `+2.71 VP` |

### 1.3 第一阶段满跑执行方案（二选一）

#### 方案 1（强烈推荐）：阿里云抢占式 `ecs.c8a.48xlarge`（192 vCPU / 384 GiB，~¥8.22/时）
- **预期耗时与成本**：50 轮 × 192 局 `Gumbel-128`（**9,600 局深搜自对弈** + 每 5 轮 200 局双门禁评测）约 **1.5–2 小时**，总费用约 **¥15–18**。
- **创建配置要点**：
  - 规格：`ecs.c8a.48xlarge`（AMD Zen 4 EPYC，原生 AVX2/FMA/AVX-512）
  - 时长与出价：`设定实例使用 1 小时` + `使用自动出价` + 中断模式选 **`节省停机`**（绝不删盘）
  - 镜像：`Ubuntu 24.04 64 位`，公网 IP 按使用流量（CDT，带宽峰值选 50–100 Mbps），取消勾选“文件备份”
  - **停费防呆**：在控制台设置 `定时释放`（例如 4 小时后兜底）；跑完且 `scp` 拉回本地后**立刻手动点“释放”**（⚠️ 切勿依赖 Linux 内 `sudo poweroff`，普通停机不会停费！）。
- **上机启动命令**（先将本地 `training/data/cold_start.bin` 通过 `scp` 传到服务器同路径；192 核必须设 `OPENBLAS_NUM_THREADS=16`）：
  ```bash
  sudo apt update && sudo apt install -y g++ git python3-numpy tmux
  git clone --depth 1 -b feat/past-future-ai https://github.com/tangqiuyuan724/Age_of_Innovation.git
  cd Age_of_Innovation && python3 training/cpp_engine/build.py --force && python3 training/jax_rl/make_base_init.py

  tmux new -s aoi
  OPENBLAS_NUM_THREADS=16 OMP_NUM_THREADS=16 python3 -u training/jax_rl/train_loop.py \
    --stage 2 --resume \
    --init-ckpt packages/bot/src/weights/aoiExpChampion.bin \
    --base-ckpt training/data/nn_base_init.bin \
    --cold-start training/data/cold_start.bin \
    --out training/runs/c8a_v2_1_qroot_g128 \
    --iters 50 --games-per-iter 192 --steps 400 \
    --eval-every 5 --eval-seeds 25 \
    --expansion-ratio 0.55 --res-gate-base 0.15 --res-scale-exp 0.35 --base-anchor-weight 0.20 \
    --search-mode gumbel128 --lr 8e-5 --threads 192
  ```

#### 方案 2（零费用备选）：本地 Mac 继续 `--resume` 补跑 15 → 45 轮
- 约 2 小时，延续 `training/runs/local/v2_1_qroot_test/` 把 `loss` 跑至完全收敛。

### 1.4 第一阶段验收与上线门禁（三方评测，各 200 局扩展 + 200 局基础）

必须全部通过才替换 `packages/bot/src/weights/aoiExpChampion.bin`（并同步重新导出 `aoiExpBundle.json`）：
1. **`V2.1-G64` vs `NN-Base`**：扩展净胜分 `> +13.0 VP` 且基础净胜分 `> +11.7 VP`；
2. **`V2.1-1Turn` vs `NN-Base`**：纯裸价值网络基础 `>= +1.3 VP` 且扩展 `>= +5.6 VP`（证明盘面价值预测本身确实进步，而非仅靠搜索掩盖）；
3. **`V2.1-G64` vs `V1-G64`（同深度单挑）**：扩展与基础均为正向净胜分。

---

## 2. 第二阶段（中长期大升级）：81 格 Hex-GNN + 4 人 Cross-Attention

### 2.1 为什么要升级网络架构？
- 当前 `AoI-Value`（392d）与 `ResTower`（512d）的输入是**手工汇总特征**（各色建筑数量、最大连通块大小、资源总数等），模型无法真正看见：
  - 81 格六边形地图上**具体哪一格被对手卡死、哪两条河岸可以架桥连城、哪些地块之间能蹭魔**；
  - **4 位玩家两两之间的精准资源/学科/宫殿/顺位博弈关系**。
- 只有引入空间图结构与玩家间注意力，才能突破现有 512 维特征的天花板。

### 2.2 部署级紧凑架构设计（兼顾强度与线上 CPU 延迟）

> **核心工程约束**：线上推理运行在 CPU `aoi_exp_worker` 中，必须保证 `Gumbel-64` 平均单步延迟控制在 **< 60ms** 内。因此网络必须设计为 **紧凑部署级（~0.8M–1.5M 参数，C++ AVX2/AVX-512 友好）**，不能做 50M 参数的重型模型。

- **输入表示**：
  1. **81 格棋盘节点特征 `[81, F_hex]`**（~24–32 维/格）：地形类型 one-hot、建筑类型（无/工坊/行会/宫殿/学校/大学）、归属玩家（己方/3 个相对顺位对手）、是否已组城、是否带附楼/时间旅行标记、到己方已有建筑的地形铲数距离、邻接建筑魔力势能。
  2. **静态六边形邻接矩阵 + 隔河/航行/桥梁边表**（预编译常量表，零动态建图开销）。
  3. **4 人玩家特征 `[4, F_player]`**（~64 维/人）：资源、收入、魔力三碗、派系、宫殿、能力板、创新板、学科等级、Pass 状态、解锁与时间旅行标记。
  4. **全局公共上下文 `[F_global]`**：当前轮次、剩余轮次计分板、剩余奖励板、公共能力板/创新板池。
- **主干网络**：
  1. **3 层轻量 Hex-GNN（Residual Graph Conv / GIN-like）**：`[81, 32] → [81, 48] → [81, 48]`，每层做固定 6 邻居聚合 + 桥梁/航行邻接聚合 + `Linear + LN + SiLU`，最后做按归属分池化（己方建筑池化 / 对手池化 / 可拓展空地池化 / 全局 Mean+Max 池化）。
  2. **4 人 Multi-Head Cross-Attention（2 层，4 heads，d=64）**：4 个玩家 token 融合各自的地图池化表征后相互做自注意力，显式建模卡位与抢顺位博弈。
  3. **双路残差融合头**：与冻结原版 `td50 + td52` 隐层（或独立价值头）融合，输出 **4 人终局总分预测 + 5 维终局拆解 + 10 维跨轮里程碑**；同时将当前动作落点格的 GNN 节点嵌入直接喂给 **`ActionPriorMLP`**，大幅提升候选着法空间先验排序质量。

### 2.3 硬件分工与两步执行路线（最省钱最快）

| 子阶段 | 任务内容 | 最佳硬件 | 预计耗时与成本 |
| :--- | :--- | :--- | :--- |
| **Step 2A-1：海量高质量棋谱生成** | 用第一阶段最强 **V2.1 冠军** 跑 **10,000–20,000 局 `Gumbel-128`**（基础 + 扩展各半），导出完整 `81 格棋盘张量 + 4 人状态 + 终局拆解 + Q_root` 离线数据集（~2–4 GB） | **阿里云 `c8a.48xlarge`（192 核 CPU）** | ~2–3 小时，约 ¥16–25 |
| **Step 2A-2：GPU 离线蒸馏冷启动** | 将数据集加载到 GPU，纯张量批量训练 **Hex-GNN + 4 人 Cross-Attention**（多 epoch + Cosine LR + 数据增强），零 CPU 瓶颈、100% 吃满显卡，直接蒸馏到追平甚至超越 V2.1 | **Colab A100 或阿里云抢占式单卡 GPU（A10/L20/4090）** | ~20–40 分钟，几元至免费 |
| **Step 2B-1：C++20 SIMD 推理接入** | 升级权重格式为 `AOIW-v2`，在 `simd_nn.cpp` 与 `aoi_exp_worker` 实现预编译邻接表的 Hex-GNN + Attention SIMD 算子，并补齐 Python vs C++ `< 1e-5` 数值等价单测与延迟压测（目标 `G64 < 60ms`） | 本地 Mac 开发与单测 | 开发验证 |
| **Step 2B-2：在线 RL 自对弈精调与验收** | 用已收敛的 Hex-GNN 跑 20–40 轮在线 `Gumbel-128` 强化微调（`c8a` 刷局 + GPU/CPU 同步训练），通过 400–800 局双门禁评测后正式替代 V2.1 成为新一代 `NN-Exp` 冠军 | `c8a` + GPU 配合 | ~2–3 小时 |

---

## 3. 关键文件索引

- **C++20 规则引擎、特征编码与 Gumbel `Q_root` 蒸馏**：`training/cpp_engine/src/gumbel_mcts.cpp`、`training/cpp_engine/src/encode_features.cpp`、`training/cpp_engine/src/simd_nn.cpp`
- **JAX / NumPy 联合训练与双门禁主循环**：`training/jax_rl/models.py`、`training/jax_rl/train_loop.py`、`training/jax_rl/make_base_init.py`
- **多维双盲评测台**：`training/arena/run_arena.py`、`training/arena/report.py`
- **云端一键 Notebook**：`training/notebooks/colab_train_tpu_a100.ipynb`、`training/notebooks/kaggle_train_tpu.ipynb`
- **线上部署推理进程与权重**：`packages/bot/src/exp/cppExpWorker.ts`、`packages/bot/src/weights/aoiExpChampion.bin`、`training/cpp_engine/src/worker_main.cpp`
