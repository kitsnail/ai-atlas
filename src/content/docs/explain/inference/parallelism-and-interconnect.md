---
title: 第 5 站 并行与互联
description: 单卡装得下且延迟达标时先起 DP 多副本；破单卡在机内 NVLink 切 TP，破单机按稠密走 PP、MoE 主力走 EP。
stage: budding
sidebar:
  order: 5
---

:::note[核心结论]
**单卡装得下且延迟达标时，扩吞吐永远先起独立副本（数据并行，Data Parallelism，DP）**；只有撞上显存或单请求延迟墙才切模型，且必须**把最频繁的通信留在最快的链路上**。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/tp-vs-pp.svg" alt="单卡装得下扩 DP 副本、破单卡机内 NVLink 切 TP 与破单机跨节点走 PP 或 EP 对比" />
  <figcaption>图 1　按拓扑选切法：单卡装得下先扩 DP 副本；破单卡机内 NVLink 切张量并行（Tensor Parallelism，TP），破单机走流水线并行（Pipeline Parallelism，PP）或专家并行（Expert Parallelism，EP）。</figcaption>
</figure>

## 破单卡 80 GB 墙靠机内 NVLink 切 TP，出域就会撞上带宽断崖

承接前四站：8B 模型（16 GB）单卡装得下，8 张卡应起 8 个独立副本（`DP=8`，零卡间通信、吞吐翻 8 倍），硬切反而白交同步税。第一道墙是 70B 稠密模型（如 Llama-3.3-70B，80 层，BF16 权重 `140 GB`）——单张 80 GB 卡装不下，或单卡带宽压不下严苛 TPOT，这才轮到 **TP**。

每层含注意力与前馈网络（Feed-Forward Network，FFN）两子层，Megatron 风格 TP 每层做 `2` 次串行 all-reduce（80 层共 **`160` 次/token**），顺带合并多卡 HBM 带宽压低 TPOT。

```text
TP 同步   = 2 次/层 × 80 层 = 160 次/token 串行 all-reduce
单向带宽  = H100 NVLink 4（450 GB/s）vs InfiniBand NDR（Next Data Rate，400 Gb/s）= 50 GB/s → 差 9 倍
16 卡 70B = DP=2 × TP=8（两台各 8 卡副本，零跨机），绝非跨机 TP=16
```

H100 [卡间互联 NVLink 4](/explain/gpu/interconnect/) 带宽比跨机 400 Gb/s 网卡高 9 倍（未计交换机延迟）。`160` 次同步离开单机 8 卡 NVSwitch 域即断崖下跌，**16 卡跑 70B 正解是 `DP=2 × TP=8`**，把 TP 锁在机内。

## 破单机 640 GB 墙才跨机切模型，稠密走 PP、MoE 主力走 EP

第二道墙是超大模型，如 DeepSeek-R1 671B 混合专家（Mixture of Experts，MoE）原生 FP8 权重 `671 GB`，单机 `8×80 GB = 640 GB` 装不下，必须跨机走远程直接内存访问（Remote Direct Memory Access，RDMA）高速网络（[集合通信路径](/explain/network/collective-path/)）：

- **超大稠密模型 → PP**：按层分到多机，仅在 `P−1` 个段间边界传一次激活，避开跨机 `2L` 次同步。**推理里 PP 只帮你装下模型，不降单请求延迟**（token 仍串行过全层），微批（micro-batch）不满还会留填充/排空气泡。
- **现代 MoE 模型 → EP + DP Attention（注意力层不切头、按请求复制以省同步）**：路由专家散到多机多卡，专家层用 all-to-all 分发聚合 token，消除 PP 跨机串行段延迟，是千亿 MoE 跨机主力；代价是热门专家不均拖慢尾延迟。

| 并行方式 | 切什么与通信模式 | 适用拓扑边界 | 线上失效信号 |
| --- | --- | --- | --- |
| **DP** | 整模复制；副本间零通信，网关分发 | 单卡装得下，或跨机扩 TP 副本 | 副本负载不均、单请求延迟未降 |
| **TP** | 切单层矩阵；每层 2 次 all-reduce（`2L` 次） | 单机 NVLink / NVSwitch 域 | NVIDIA 集合通信库（NVIDIA Collective Communications Library，NCCL）耗时飙升 |
| **PP** | 按层分段；仅在 `P−1` 边界传激活 | 跨机 RDMA 网络（超大稠密） | GPU 周期空转气泡、大微批爆显存 |
| **EP** | 按 MoE 专家分卡；all-to-all 分发聚合 | 机内或跨机 RDMA 网络（MoE 主力） | 热门专家拥堵、全批尾延迟抖动 |

## 上线前用拓扑矩阵验明正身，别把 TP 组落到 PCIe 慢链路上

上线前先查卡间物理连接矩阵：

```bash
nvidia-smi topo -m
```

矩阵交叉格 `NV#` 表示直连 NVLink，`SYS` 表示绕经 PCIe 与 CPU。TP 组只能落在全 `NV#` 子集上；出现 `SYS` 说明通信已掉出快链路（无 NVLink 的纯 PCIe 机型若单卡装不下，宜改用机内 PP 避开高频同步）。

:::caution[四个最容易踩的并行误判]
- **把 8B 硬切 TP** → 单卡 16 GB 装得下时，8 卡应起 `DP=8` 吞吐翻 8 倍；硬切只白交同步税。
- **跨机切 TP** → 跨机 `2L` 次串行 all-reduce 撞上 9 倍带宽落差与交换机延迟，得不偿失。
- **忽略机柜拓扑** → 同组跨机柜绕行 spine 交换机，链路骤降且抖动放大，调度须感知物理拓扑。
- **拿双向纸面带宽当有效带宽** → NVLink 900 GB/s 是双向（先折半），实测 bus bandwidth（折算集合通信拓扑系数的有效总线带宽）仍低于线速；定切法前先实测。
:::

**一句话复述。** 装得下先扩 DP 副本，破单卡在机内 NVLink 切 TP，破单机按稠密或 MoE 分走 PP 与 EP；通信越碎的切法，越不能离开快链路。

**自检：手头有 2 台 8×80 GB H100 服务器（共 16 卡），分别要上线 70B BF16 稠密模型和 671B FP8 MoE 模型，各自该怎么定切法？**

<details>
<summary>核对思路</summary>

70B BF16 权重约 140 GB，单机 8 卡（640 GB）装得下且留足 KV 池，应配成 `DP=2 × TP=8`（两台各跑独立 8 卡实例，零跨机通信）；671B FP8 超过单机 640 GB 容量，必须两台合跑一套实例，MoE 优先采用跨机 `EP`（配合机内 TP 或 DP Attention）。

</details>

下一站：[第 6 站 平台与运维](/explain/inference/platform-and-operations/)——把切好的单机或多机实例交到 Kubernetes 上，看控制面与数据面每一层怎么坏、怎么查。

**延伸阅读。**

- [vLLM 文档：Distributed Inference](https://docs.vllm.ai/en/stable/serving/distributed_serving.html) —— DP、TP、PP、EP 的切分与通信模式对照。
- [nccl-tests](https://github.com/NVIDIA/nccl-tests) —— bus bandwidth 与 algbw 口径定义及实测工具。
- [NVIDIA NVLink/NVSwitch](https://www.nvidia.com/en-us/data-center/nvlink/) —— 单机 8 卡全互联拓扑与带宽规格。
