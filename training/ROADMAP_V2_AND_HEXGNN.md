# 革新纪元（Age of Innovation）NN-Exp 价值网络演进计划（V2.1 蒸馏 → B 档深算 Hex-GNN 架构升级）

> **分支纪律**：所有 `NN-Exp` 相关代码、权重与训练文档均保留在 **`feat/past-future-ai`** 分支，暂不合并至 `main`（`main` 保持与 `origin/main` 严格对齐）。

---

## 0. 当前基线与已锁定工程约束

- **当前线上冠军权重**：`packages/bot/src/weights/aoiExpChampion.bin`（V1 Stage 2 Iter 35，`resGateBase=0.05`，`resScaleExp=0.35`，约 2.0 MB）。
- **线上推理架构与思考预算（已放宽至 B 档强力深算）**：
  - 独立常驻异步 C++20 子进程 `packages/bot/native/aoi_exp_worker`（不阻塞 Node.js 事件循环，支持 `AOI_NN_EXP_MODE=gumbel32|gumbel64|gumbel128|gumbel256`）。
  - **线上单步思考预算（B 档）**：平均 **`0.5 ~ 1.5s`**（关键复杂大回合允许到 **`2 ~ 3s`**；普通单选/免费转换毫秒级秒回）。
  - *注：当前 V1 跑 `Gumbel-64` 均值仅 **23.47ms**（连 `Gumbel-256` 也仅 ~100ms），放宽至 B 档预算不仅让第一阶段线上可直接开启 `Gumbel-128/256`，更为第二阶段全图感受野 Hex-GNN 打开了 300~450 万参数的充足算力空间。*
- **固定评测基准（Benchmark）**：4 人局 / `aoi-base` 地图 / 逆序蛇形标准轮抽 (`reverseSnake`) / 官方强化包常开 (`enhanced=true`) / 船扩关 (`ships=false`) / DIY 与民间派系关 (`diy=false`)。
- **V1 实测基准成绩**：

| 评测维度 | `Gumbel-64` vs `NN-Base` | 纯 `one_turn` vs `NN-Base` |
| :--- | :---: | :---: |
| **《过去与未来》扩展局** | **`+13.00 ± 3.90 VP`**（WinShare 30.9%，均分 156.76，6/6 扩展派系全正） | `+5.64 ± 4.85 VP` |
| **纯基础防遗忘局** | **`+11.74 ± 3.53 VP`**（WinShare 29.5%，均分 173.52，11/11 基础派系全正） | `+1.28 ± 3.39 VP` |

> **关键对照组结论**：仅给原版 `AoI-Value` 裸接 `Gumbel-64` 在基础局几乎零增益（`+0.25 ± 5.98 VP`），而 `NN-Exp-G64` 同深度单挑 `AoIValue-G64` 净胜 **`+14.41 VP`（基础）/ `+6.59 VP`（扩展）**——证明“更强的盘面价值网络 + 动作先验网络”是 Gumbel 搜索的核心放大器。

---

## 1. 第一阶段：V2.1 `Q_root` 价值蒸馏 + `>= 200 VP` 顶尖锚点常驻（当前阶段）

### 1.1 `Q_root` 蒸馏的核心作用与上限

一句话：**把“离线花大算力深搜出来的远见 (`Q_root`)”，压缩进“瞬间直觉打分 (价值网络)”里，制造 AlphaZero / KataGo 式的滚雪球正循环。**

1. **去噪、加速收敛**：4 人桌游终局分方差极大；采用 Gumbel MuZero 标准无偏根节点期望 $Q_{\text{root}}(p) = \sum_k \pi_{\text{improved}}(k) \bar{Q}_k(p)$（已消除 Gumbel 探索分支噪声）混入训练目标，显著降低梯度噪声。
2. **滚雪球飞轮效应**：当价值网络吸收了上一代 `Gumbel-128` 的深搜经验后，下一代搜索在叶子节点上相当于“站在深搜肩膀上再往前看”，有效视野从 2 步拉长到 3–4 步。
3. **热替换零架构变动**：直接替换 2 MB `.bin` 即可生效，配合 B 档预算线上还可直接切 `AOI_NN_EXP_MODE=gumbel128` 或 `gumbel256`。
4. **明确上限**：只能榨干当前 **512 维手工汇总特征**的潜力，无法凭空看见 81 格具体地图卡位与动态航行连城拓扑——后者由第二阶段 **Hex-GNN** 解决。

### 1.2 已落地的 V2.1 完整加固配方

结合 V2.0→V2.1 本地实验复盘与代码审阅，第一阶段现已锁死以下 **5 项防漂移机制**：

| 机制 | 具体实现 | 解决的问题 |
| :--- | :--- | :--- |
| **1. 无偏 `Q_root` + KataGo 80/20 混合** | `Q_root = \sum \pi_imp * \bar{Q}_k`；`v_boot = v_net` 锚定终局，最终目标 **`0.80 TD(λ=0.85) + 0.20 Q_root`** | 彻底消除双重自举漂移与 Gumbel 探索分支偏差 |
| **2. 干净回合间快照** | 仅附着在 `!st.turn.active` 回合间快照上，不额外 push 重复快照 | 保持 `TD(λ)` 衰减尺度一致，与 `one_turn` 评估分布零偏差 |
| **3. `>= 200 VP` 顶尖高手常驻锚点池** | 从 `cold_start.bin` 筛出 **`final_vp >= 200`（共 `13,898` 条，Top 10.1%，扩展 7,723 + 基础 6,175）** 存入独立不淘汰池 `ReplayBuffer.anchor`，并按轮次减去基础局幸存者截距偏移（零乐观偏置）；每步固定混合 **15% 顶尖锚点 + 85% 实时 4 人自对弈** | 解决阿里云 192 核跑 7 轮后真人数据被环形池 100% FIFO 挤出的隐患，同时剔除低分崩盘样本、保留顶尖大局观 |
| **4. 温和基础门控与精调学习率** | `resGateBase = 0.15`（3 倍温和放开）、`baseAnchorW = 0.20`、`lr = 8e-5` | 允许超越原版 `AoI-Value` 且不冲击既有特征表征 |
| **5. 固定验证种子三门禁（Triple-Gate）** | 固定验证种子集同时考核：<br>• **Gate 1A**：基础局纯 `one_turn` vs `NN-Base >= -0.50 VP`<br>• **Gate 1B**：扩展局纯 `one_turn` vs 起点 V1 `>= -0.50 VP`<br>• **Gate 2**：扩展局 `Gumbel` vs 当前冠军 `>= +1.00 VP` | 彻底堵死“靠 `ActionPrior` + 运气种子虚高晋升、裸价值网络暗中退化”的漏洞 |

### 1.3 第一阶段满跑执行方案（阿里云 192 核 `ecs.c8a.48xlarge`）

- **预期耗时与成本**：50 轮 × 192 局 `Gumbel-128`（**9,600 局深搜自对弈** + 每 5 轮固定种子三门禁评测）约 **1.5–2 小时**，总费用约 **¥15–18**。
- **创建配置与停费防呆**：
  - 规格：`ecs.c8a.48xlarge`（192 vCPU / 384 GiB，AMD Zen 4 EPYC），`1 小时保护期` + `自动出价` + 中断模式选 **`节省停机`**；
  - 镜像：`Ubuntu 24.04 64 位`，公网 IP 按使用流量（CDT，峰值 50–100 Mbps），取消勾选“文件备份”；
  - 控制台设 `定时释放`（4 小时后兜底）；跑完且 `scp` 拉回本地后**立刻在控制台手动点“释放”**（⚠️ Linux 内 `sudo poweroff` 默认不会停费！）。
- **上机完整命令**：
  ```bash
  # (1) 在云主机装环境、拉代码并编译 C++20 SIMD 引擎 + 原版基准权重
  sudo apt update && sudo apt install -y g++ git python3-numpy tmux
  git clone --depth 1 -b feat/past-future-ai https://github.com/tangqiuyuan724/Age_of_Innovation.git
  cd Age_of_Innovation && python3 training/cpp_engine/build.py --force && python3 training/jax_rl/make_base_init.py

  # (2) 在你本地 Mac 终端执行：把 800 局真人冷启动包上传到云主机
  scp /Users/tangqiuyuan/.gemini/antigravity/worktrees/Age_of_Innovation/train_expanded_ai_tpu/training/data/cold_start.bin root@<公网IP>:~/Age_of_Innovation/training/data/cold_start.bin

  # (3) 回到云主机开 tmux 启动 192 核满速训练（必须设 OPENBLAS_NUM_THREADS=16 防止 192 核线程超限）
  tmux new -s aoi
  OPENBLAS_NUM_THREADS=16 OMP_NUM_THREADS=16 python3 -u training/jax_rl/train_loop.py \
    --stage 2 --resume \
    --init-ckpt packages/bot/src/weights/aoiExpChampion.bin \
    --base-ckpt training/data/nn_base_init.bin \
    --cold-start training/data/cold_start.bin \
    --anchor-min-vp 200 --anchor-mix-ratio 0.15 \
    --out training/runs/c8a_v2_1_qroot_g128 \
    --iters 50 --games-per-iter 192 --steps 400 \
    --eval-every 5 --eval-seeds 25 \
    --expansion-ratio 0.55 --res-gate-base 0.15 --res-scale-exp 0.35 --base-anchor-weight 0.20 \
    --search-mode gumbel128 --lr 8e-5 --threads 192
  ```

### 1.4 第一阶段验收门禁（三方独立种子评测，各 200 局扩展 + 200 局基础）
1. **`V2.1-G64` vs `NN-Base`**：扩展净胜分 `> +13.0 VP` 且基础净胜分 `> +11.7 VP`；
2. **`V2.1-1Turn` vs `NN-Base`**：基础 `>= +1.3 VP` 且扩展 `>= +5.6 VP`（证明裸盘面价值预测实质超越 V1）；
3. **`V2.1-G64` vs `V1-G64`（同深度单挑）**：扩展与基础均为正向净胜分。
通过后更新 `packages/bot/src/weights/aoiExpChampion.bin` 并执行 `export_to_bot.py` 同步更新 `aoiExpBundle.json`。

---

## 2. 第二阶段（中长期大升级）：全图感受野 Hex-GNN + 4 人 Cross-Attention（B 档预算解锁版）

### 2.1 升级目标：突破 512 维手工汇总特征天花板
让价值网络与动作先验网络直接看见 **81 格六边形地图完整拓扑、动态水路/桥梁/挖洞连通关系、卡位态势** 以及 **4 家两两之间的资源/学科/宫殿/顺位博弈**。

### 2.2 B 档预算下的架构规格与两条必守计算准则

得益于线上单步预算放宽至 **B 档（平均 `0.5 ~ 1.5s`，关键大回合 `2 ~ 3s`）**，我们不再受限于微缩玩具 GNN，可直接上**全图感受野规模（~3.0M–4.5M 参数）**，同时严守两条零损加速准则把算力 100% 用在刀刃上：

1. **准则 A — 一盘一算、4 座联出（Board-Once 4-Seat Joint Head）**：
   - 同一盘面的 81 格图结构对 4 位玩家完全共享；Hex-GNN + 4 人 Cross-Attention **每个盘面只运行 1 次前向**，同时输出 4 个座位的终局总分 `scores_4[0..3]`（+ 拆解与里程碑），天然省去 **4 倍** 重复图卷积开销。
2. **准则 B — 父节点格子嵌入缓存供 `ActionPrior` `O(1)` 复用**：
   - MCTS 树节点展开时缓存当前盘面的 `[81, 96]` 格子表征；评估 20~35 个候选宏动作的 `ActionPriorMLP` 时，直接 `O(1)` 查表读取动作目标落点格的嵌入向量与玩家 token 拼接打分，**不在树内对每个候选子状态重复跑 GNN**。
3. **主干网络规格（`AOIW-v2`）**：
   - **节点输入 `[81, 36]`**：有效格掩码、地形 one-hot、建筑类型、4 家相对顺位归属、是否已组城、附楼/时间旅行标记、各玩家到该格的铲数距离、邻接魔力势能。
   - **多关系动态边通道（5 类边，解决静态邻接盲区）**：① 直接相邻陆地/建筑边、② 已建桥梁边、③ 各玩家当前航行等级可达的隔河水路边、④ 可架桥河道虚边、⑤ 鼹鼠挖洞/飞行跨格可达边。
   - **5 层 × 96 维多关系残差 Hex-GNN**：5 跳感受野覆盖半张地图以上的建城走廊与跨河集群；按 `[81, 96]` 矩阵化组织以便 C++ AVX2/AVX-512 批量 GEMM 满吞吐执行，再按 4 家归属分别做建筑池化 / 邻接空地池化 / 全局 Mean+Max 池化。
   - **3 层 4 人 Multi-Head Cross-Attention（4 heads, d=128）+ 冻结基座双路融合头**：4 个玩家 token 融合全局上下文与各自的地图池化表征做交互注意力，叠加冻结 `td50 + td52` 基线输出 4 座联合价值，线上 CPU 跑 **`Gumbel-128`** 单步均值稳落在 **`0.4 ~ 1.2s`**（B 档甜点区）。
4. **双轨部署兼容策略**：
   - C++ `aoi_exp_worker` 升级支持 `AOIW-v2`（Hex-GNN）作为线上主力；
   - 纯 TypeScript 回退包 `aoiExpBundle.json` **长期保留第一阶段最强 V2.1 (`AOIW-v1`)**，作为无 C++ 二进制环境或纯浏览器本地运行的零维护轻量兜底，无需在 TS 中重复维护慢速 GNN。

### 2.3 多样化数据与硬件分工路线（`c8a` 192 核刷谱 + GPU 训网）

| 子阶段 | 任务内容与防过拟合设计 | 最佳硬件 | 预计耗时与成本 |
| :--- | :--- | :--- | :--- |
| **Step 2A-1：多样化海量棋谱生成** | 生成 **15,000–20,000 局** 完整 81 格张量 + 4 人状态数据集（~3–5 GB），严格按 **3 类分布混合** 防止真人怪招下出现 Off-policy 价值幻觉：<br>• **60%** V2.1 `Gumbel-128` 强强自对弈<br>• **25%** 混桌探索局（V2.1 + `NN-Base` + 高温探索 AI 同桌制造大优/大劣非对称残局）<br>• **15%** `backups/aoi.sqlite` 真实人类对局重编码（高分权重加倍） | **阿里云 `c8a.48xlarge`（192 核 CPU）** | ~2–3 小时，约 ¥16–25 |
| **Step 2A-2：GPU 离线混合监督冷启动** | 在 GPU 上大 batch 训练 5 层 Hex-GNN + Attention；监督标签采用 **`0.75 * 真实终局 TD(λ) + 0.25 * V2.1 Q_root`**（既借用 V2.1 低方差引导，又不被 512d 特征上限锁死），辅以 5d 拆解、10d 里程碑与 `ActionPrior` KL 蒸馏 | **Colab A100 或阿里云抢占式单卡 GPU（A10/L20/4090）** | ~30–45 分钟 |
| **Step 2B-1：C++20 AVX2/AVX-512 推理接入** | 在 `simd_nn.cpp` 与 `aoi_exp_worker` 实现 `AOIW-v2` 矩阵化 Hex-GNN + 4 座联合头 + 父节点嵌入缓存，通过 Python vs C++ `< 1e-5` 等价单测与 B 档延迟压测（`Gumbel-128` 均值 `< 1.2s`） | 本地 Mac 开发与单测 | 开发验证 |
| **Step 2B-2：在线 RL 自对弈精调与验收** | 用已收敛的 Hex-GNN 跑 25–40 轮在线 `Gumbel-128` 自对弈强化（保留 `>= 200 VP` 真人常驻锚点），通过 400–800 局基础 + 扩展三方评测后正式上线 `feat/past-future-ai` | `c8a` + GPU 配合 | ~2–3 小时 |

---

## 3. 关键文件索引

- **C++20 规则引擎、特征编码与 Gumbel `Q_root` 蒸馏**：`training/cpp_engine/src/gumbel_mcts.cpp`、`training/cpp_engine/src/encode_features.cpp`、`training/cpp_engine/src/simd_nn.cpp`
- **JAX / NumPy 联合训练、常驻 `>=200 VP` 锚点与三门禁主循环**：`training/jax_rl/models.py`、`training/jax_rl/train_loop.py`、`training/jax_rl/make_base_init.py`
- **多维双盲评测台**：`training/arena/run_arena.py`、`training/arena/report.py`
- **云端一键 Notebook**：`training/notebooks/colab_train_tpu_a100.ipynb`、`training/notebooks/kaggle_train_tpu.ipynb`
- **线上部署推理进程与权重**：`packages/bot/src/aoiValue/cppExpWorker.ts`、`packages/bot/src/aoiValue/expPlayer.ts`、`packages/bot/src/weights/aoiExpChampion.bin`、`training/cpp_engine/src/worker_main.cpp`
