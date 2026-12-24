---
title: 第 5 站 并行与互联
description: 张量并行每层要做 2 次 all-reduce，只在 NVLink 域内划算；跨机切模型靠流水线并行，代价是流水线气泡。
stage: budding
sidebar:
  order: 5
---

:::note[核心结论]
多卡切模型由**互联拓扑**决定，不由参数量决定：**把最频繁的通信留在最快的链路上**——机内 NVLink 跑张量并行（TP），跨机网络跑流水线并行（PP），顺序不能反。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/tp-vs-pp.svg" alt="张量并行在机内 NVLink 域每层切分并做层内 all-reduce，流水线并行跨机按层切分并在段间边界传激活且存在流水线气泡" />
  <figcaption>图 1　张量并行（TP）与流水线并行（PP）的切分边界与通信位置对比。</figcaption>
</figure>

## 为什么机内 8 卡 TP 是甜点，跨机必须换 PP

标准 Transformer 每层含 Attention 与 FFN 两个子层，Megatron 风格张量并行（Tensor Parallelism，TP）在每个子层末尾都要做一次 all-reduce 把部分和加齐。通信频率和链路带宽决定切法边界：

```text
TP 通信次数   = 每层 2 次 × L 层 = 2L 次串行 all-reduce（32 层 64 次，80 层 160 次）
同口径单向带宽 = H100 NVLink 4（450 GB/s） vs NDR 400 Gb/s 网卡（50 GB/s）→ 差 9 倍（未计交换机延迟）
PP 气泡占比   ≈ (P − 1) ÷ (M + P − 1)  （P = 流水线段数，M = micro-batch 数）
```

- **TP 留在机内 8 卡**：2L 次串行往返摊不进计算里，必须待在 NVLink / NVSwitch 域内；HGX 单机正好 8 卡全互联，所以甜点是单机 8 卡，不是 4 也不是 16。
- **跨机换 PP**：流水线并行（Pipeline Parallelism，PP）按层切到多机，只在 P−1 个段边界各传一次激活，和 TP 的 2L 次不是一个量级；代价是填充和排空期间产生 GPU 空转（气泡），调大 micro-batch 可压低气泡，但同时在飞的激活会多占显存。

## TP、PP、EP 的适用拓扑与代价

世界大小等于 `TP × PP`（专家并行视实现），三种切法的通信模式与瓶颈各不相同：

| 切法 | 切什么 & 通信模式 | 适用拓扑 | 代价与线上失效信号 |
| --- | --- | --- | --- |
| **TP**（张量并行） | 单层矩阵；每层 2 次环式 all-reduce，每卡收发约 `2(N−1)/N` 倍激活，步数 `2(N−1)` | 机内 NVLink / NVSwitch 域 | 每步等最慢卡，出域效率断崖；**NCCL 时间占比升高** |
| **PP**（流水线并行） | 按层分段；仅在 P−1 个边界传激活 | 跨机高速网络 | 填充/排空气泡浪费算力；**GPU 周期性空转、micro-batch 调大后显存吃紧** |
| **EP**（专家并行） | 混合专家（Mixture of Experts，MoE）按专家分卡；all-to-all 通信 | 机内或高速网络 | 负载不均，最慢专家拖累整批；**专家热点、尾延迟抖动** |

## 现场核对卡间拓扑

切法有没有落到快链路上，看一眼卡间连接矩阵就知道：

```bash
nvidia-smi topo -m
```

输出矩阵里 `NV#` 表示同一条 NVLink 链路，`SYS` 表示要经过 PCIe 和 CPU。TP 组只应落在 `NV#` 覆盖的卡上；一旦出现 `SYS`，说明通信已经跨出快链路。

:::caution[四个最容易踩的并行误判]
- **卡越多就一定越快** → 通信和气泡会吃掉收益，两组 8 卡各自独立服务往往胜过 16 卡硬切。
- **把 TP 跨机部署** → 跨机做 2L 次 all-reduce 通常得不偿失。
- **忽略机柜与交换机拓扑** → 同一个 TP 组跨机柜走上层 spine 交换机，链路从 450 GB/s 掉到 50 GB/s 单向，差一个数量级。
- **拿纸面双向带宽当实测带宽** → NVLink 标称 900 GB/s 是双向（比较前先折半），折完集合通信大消息下的 bus bandwidth 也到不了线速，账面常差一半；切法前先测实测带宽。
:::

**自检：为什么 8 卡机内 TP 通常是甜点，TP=16 跨两台机器往往不划算？**  
下一站：[第 6 站 平台与运维](/explain/inference/platform-and-operations/)——切好的一组装进 Kubernetes，从提交到首字，看每一层怎么坏、怎么查。

**延伸阅读。**

- [vLLM 文档：Distributed Inference](https://docs.vllm.ai/en/stable/serving/distributed_serving.html) —— TP、PP、EP 各切什么、通信模式是什么；选切法前先看它。
- [nccl-tests](https://github.com/NVIDIA/nccl-tests) —— bus bandwidth 与 algbw 的定义；判断通信是否成瓶颈时拿它对照。
- [NVIDIA NVLink/NVSwitch](https://www.nvidia.com/en-us/data-center/nvlink/) —— 拓扑图与带宽数字；弄清 TP 为什么止步 8 卡，看图就够。
