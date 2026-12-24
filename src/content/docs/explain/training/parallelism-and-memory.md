---
title: 第 2 站 并行与显存
description: 训练状态前三份按参数量算 16 字节、激活按 batch 算；7B 要 112 GB，切开是唯一出路，代价是通信。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
训练状态前三份按参数量固定占 16 字节/参数（7B 即 112 GB），激活随 batch 与序列长度线性涨。80 GB 单卡装不下必须切分，省下来的显存全部换成通信代价。
:::

<figure class="atlas-figure">
  <img src="/diagrams/training/memory-and-parallelism.svg" alt="7B 混合精度 Adam 112 GB 四份状态拆解与 ZeRO/TP/PP 切分空间关系" />
  <figcaption>图 1　7B 训练状态（112 GB）超出 80 GB 单卡上限，以及 ZeRO、TP、PP 各自切走的部分。</figcaption>
</figure>

## 训练显存拆成四份账，7B 单卡 80 GB 注定装不下

训练显存由四份组成：参数、梯度、优化器状态与激活。前三份合占 16 字节/参数，与 batch 无关；激活随 batch、序列长度和层数线性涨，长序列时可反超前三份，也是唯一能被重计算砍掉的部分。

```text
混合精度 Adam 静态状态（每参数 16 B）：
  参数 2 B + 梯度 2 B + 优化器状态 12 B（含 fp32 主权重）
7B 静态显存 = 14 + 14 + 84 = 112 GB > 单卡 80 GB（激活另计）
```

以 7B 混合精度 Adam 为例，各方案省下的状态与通信代价：

| 方案 | 切分或存储方式 | 显存与通信代价 |
| --- | --- | --- |
| 单卡 | 参数 14 + 梯度 14 + 优化器 84 GB | 共 112 GB，激活另计 |
| DP | 每卡存全份，只切 batch | 显存不变，梯度 AllReduce |
| ZeRO-1 | 切优化器状态 | 84 GB 摊到 N 卡 |
| ZeRO-2 | 再切梯度 | 梯度与优化器摊到 N 卡 |
| ZeRO-3 | 再切参数，用时 AllGather | 状态全摊到 N 卡 |
| TP | 切单层矩阵 | 每层前向 2 次、反向 2 次共 4 次 AllReduce |
| PP | 切层 | 边界传激活，有气泡 |
| EP | 切专家 | AllToAll，易负载不均 |

## 切什么决定通信频率，ZeRO 只是 DP 的分片存法

- **四维并行**：数据并行（Data Parallelism，DP）只切 batch、每卡存全份，是唯一不省显存的维度（单卡装得下是前提）；张量并行（Tensor Parallelism，TP）切层内矩阵；流水线并行（Pipeline Parallelism，PP）切层；专家并行（Expert Parallelism，EP）切混合专家（Mixture of Experts，MoE）的专家。
- **激活切分**：常绑在 TP 上的序列并行（Sequence Parallelism，SP）沿序列切激活，省激活不省权重。
- **DP 分片存法**：零冗余优化器（Zero Redundancy Optimizer，ZeRO）不是第五维度，ZeRO-1/2/3 依次切开优化器、梯度与参数；全分片数据并行（Fully Sharded Data Parallel，FSDP）即 ZeRO-3。

ZeRO-3 用时须收回分片，通信量是纯 DP 的 1.5 倍：

```text
设参数总量为 S：
  纯 DP  = 1 次 AllReduce（收放各一次）                         = 2S
  ZeRO-3 = 前向 AllGather + 反向 AllGather + 梯度 ReduceScatter = 3S（1.5 倍）
```

## 训练前后看一次显存，跳上去的那截就是激活

显存到底被谁占了，训练启动前后各查一次：

```bash
nvidia-smi --query-gpu=memory.used --format=csv,noheader
```

输出为单卡已用显存（默认单位 MiB，如 `74210 MiB`）。启动即占的是三份常量状态，首个 step 后跳上去的那截是激活；激活涨太快就上重计算，或先砍序列长度。

## 省显存是用通信、算力或带宽去换

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **ZeRO-3 / FSDP** | 状态按 1/N 摊到各卡 | 通信升至纯 DP 的 1.5 倍（3S） | 卡越多扩展效率越低，通信占比走高 |
| **重计算** | 砍掉激活显存 | 多一次前向，算力多约三成 | 显存刚够用，step time 明显变长 |
| **卸载** | 优化器迁到 CPU 内存或本地盘 | 吃 PCIe 与盘带宽，需足够 CPU 内存 | GPU 利用率周期性掉到 0 |
| **TP** | 单层矩阵切到多卡 | 每层 4 次 AllReduce（开 SP 为 4 次 AllGather + 4 次 ReduceScatter） | 超出单机八卡后扩展效率断崖 |

:::caution[四个容易踩的显存与切分误判]
- **只算 7B × 16 = 112 GB 就下结论** → 漏了激活；多卡摊薄状态后，长序列加大 batch 时激活会反超前三份。
- **切得越细越好** → 每多一个维度就多一类通信，维度本身有固定开销。
- **把 ZeRO 当第五种并行** → 它改的是 DP 怎么存，通信仍是 AllReduce、AllGather 与 ReduceScatter。
- **显存够也上 ZeRO-3** → 白付 1.5 倍通信代价，显存收益为零。
:::

**一句话复述。** 前三份按参数量算，激活按 batch 算；切分把 16 字节摊开，代价全换成通信。

**自检：7B、混合精度 Adam、单卡 80 GB，为什么必须切，切开之后第一个变慢的地方在哪？**

<details>
<summary>核对思路</summary>

静态状态 112 GB 超 80 GB（不含激活），必须切分；切开后通信先变慢——TP 的 AllReduce 与 ZeRO-3 的 AllGather/ReduceScatter 先于计算成瓶颈。

</details>

下一站：[第 3 站 通信与拓扑](/explain/training/communication-and-topology/)——切开后的通信落到卡间互联上，看集合通信与拓扑怎么扛。

**延伸阅读。**

- [ZeRO (SC'20)](https://arxiv.org/abs/1910.02054) —— 三级分区与每级通信量；想看清「切分换通信」这笔交换，读三级定义与对比表。
- [Megatron-LM](https://arxiv.org/abs/1909.08053) —— TP 的列切与行切；想知道每层前反向为何各两次通信，读方法一节。
- [PyTorch FSDP 文档](https://docs.pytorch.org/docs/stable/fsdp.html) —— ZeRO-3 在框架里的落地形态；动手改代码时读。
