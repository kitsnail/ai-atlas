---
title: 第 2 站 并行与显存
description: 训练状态前三份按参数量算 16 字节、激活按 batch 算；7B 要 112 GB，切开是唯一出路，代价是通信。
stage: seedling
sidebar:
  order: 2
---

**你在半山腰。** 上一站算出 7B 的训练状态要 112 GB，这一站回答两件事：一张 80 GB 的卡为什么装不下，切开之后代价落在哪。

以 7B 混合精度 Adam 为例，各切法省下的状态与通信代价：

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

**三件必须记住的事。** 一是训练显存是四份账：参数、梯度、优化器状态、激活。前三份等于参数量乘 16 字节——参数与梯度各 2 字节，优化器状态 12 字节，后者含一份 fp32 主权重——与 batch 无关：7B 是 14 加 14 加 84，共 112 GB，这 112 GB 是常量。激活不在这 112 GB 之内，也没有固定值，随 batch、序列长度和层数线性涨：短序列时二十几 GB，长序列时能超过前三份，它也是四份里唯一能被重计算砍掉的。DP 是唯一不省显存的维度：它让每张卡各存一整份状态，只把 batch 切开——单卡装得下，才是 DP 的前提。二是四个维度各切一样东西：数据并行（Data Parallelism，DP）切 batch、每步 AllReduce 梯度；张量并行（Tensor Parallelism，TP）切层内的矩阵、每层都要通信；流水线并行（Pipeline Parallelism，PP）切层、只在边界传激活；专家并行（Expert Parallelism，EP）切混合专家（Mixture of Experts，MoE）的专家、走 AllToAll。切什么决定通信有多频繁。还有一个常被绑在 TP 上用的切法：序列并行（Sequence Parallelism，SP）沿序列切激活，省的是激活，不是权重。三是零冗余优化器（Zero Redundancy Optimizer，ZeRO）不是第五个维度，是 DP 的存法：ZeRO-1 切优化器状态、ZeRO-2 再切梯度、ZeRO-3 再切参数，每升一级都要在用到时把分片收回来；框架里的全分片数据并行（Fully Sharded Data Parallel，FSDP）就是 ZeRO-3。

显存到底被谁占了，训练起来前后各看一次：

```bash
nvidia-smi --query-gpu=memory.used --format=csv,noheader
```

看到的是单卡已用显存（默认单位为 MiB，如 `74210 MiB`）。启动时那份是权重、梯度和优化器状态，是常量；第一个 step 之后跳上去的那截是激活。那一截涨得比预期快，就该上重计算，或者先砍序列长度。

**代价与征兆。** ZeRO-3 和全分片让每张卡只存 1/N 的状态，代价是每层前向反向都要 AllGather 参数、梯度还要 ReduceScatter，通信量约是纯 DP 的一点五倍——设参数总量为 S，纯 DP 每步只搬 2S（一次 AllReduce 收放两次）；ZeRO-3 前向收一次参数、反向再收一次、最后散一次梯度，三趟各 S，合起来 3S，正好是一点五倍；坏的样子是卡越多扩展效率越低，通信时间占比一路上升。重计算用算力换激活，多一次前向、算力约多三成，坏的样子是显存刚刚够、step time 明显变长。卸载把优化器状态挪到 CPU 内存或本地盘，吃 PCIe 和盘带宽、CPU 内存要够，坏的样子是 GPU 利用率周期性掉到 0。张量并行切单层矩阵，每层前向 2 次、反向 2 次共 4 次 AllReduce（开序列并行时等价拆为 4 次 AllGather 与 4 次 ReduceScatter），通信随层数线性涨，坏的样子是超过单机八卡之后扩展效率断崖。

**容易走错的地方。** 只算 7B 乘 16 等于 112 GB 就下结论：切到卡数够多、每卡摊薄之后才勉强装得下，长序列加大 batch 时激活能反超前三份。认为切得越细越好：每多一个维度就多一类通信，维度本身有成本。把 ZeRO 当第五种并行：它改的是 DP 怎么存，通信模式还是 AllReduce、AllGather 与 ReduceScatter。显存够也上 ZeRO-3：白付那份通信，收益是零。

**一句话检验：7B、混合精度 Adam、单卡 80 GB，为什么必须切，切开之后第一个变慢的地方在哪？** 答案在这一页：112 GB 大于 80 GB，所以必须切；切开之后最先变慢的是通信——TP 每层的 AllReduce、ZeRO-3 每层的 AllGather 和 ReduceScatter，它们都比计算先到瓶颈。一句话复述：前三份按参数量算，激活按 batch 算，切分把 16 字节摊开，代价换成通信。下一站就专讲这笔通信。

**延伸阅读。**

- [ZeRO (SC'20)](https://arxiv.org/abs/1910.02054) —— 三级分区与每级通信量；想看清「切分换通信」这笔交换，读三级定义与对比表。
- [Megatron-LM](https://arxiv.org/abs/1909.08053) —— TP 的列切与行切；想知道每层前反向为何各两次通信，读方法一节。
- [PyTorch FSDP 文档](https://docs.pytorch.org/docs/stable/fsdp.html) —— ZeRO-3 在框架里的落地形态；动手改代码时读。
