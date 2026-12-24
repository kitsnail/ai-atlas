---
title: 第 1 站 三个矛盾的物理来源
description: 预填充吃算力，解码吃带宽；两者不对称，显存、带宽、延迟三个矛盾都从这里长出来。
stage: seedling
sidebar:
  order: 1
---

**你在山脚。** 这一站不讲任何技术，只回答一个问题：一块 GPU 跑推理，算力为什么常常闲着。

一次请求分两个阶段，瓶颈落点相反：

| 阶段 | 做什么 | 计算特征与瓶颈 |
| --- | --- | --- |
| 预填充（prefill） | 把整段输入一次算完 | 计算密集，瓶颈在算力 |
| 解码（decode） | 每步只生成 1 个 token | 访存密集，瓶颈在带宽 |

**三件必须记住的事。** 一是预填充把整段输入一次并行算完，矩阵乘的规模跟着上下文长度走，计算单元基本不闲。二是解码每生成一个 token，都要把全部权重从显存（高带宽内存，High Bandwidth Memory，HBM）读一遍；每个参数每 token 只做一次乘加，即 2 次浮点运算，而读它要 2 字节（半精度浮点，FP16），把 2 FLOP 除以 2 字节，算术强度（arithmetic intensity）就只有 1 FLOP/byte。三是 H100 的拐点在 300 FLOP/byte 附近——989 TFLOPS 除以 3.35 TB/s，粗算约 300；1 比 300 小两个数量级以上，所以解码时 GPU 大部分时间在等数据，不在算。这不是实现不好，是物理约束。

只看利用率会被骗。在推理服务上敲：

```bash
nvidia-smi --query-gpu=utilization.gpu,utilization.memory,memory.used --format=csv
```

看到 `utilization.gpu` 接近 100%、显存也占满，并不代表算力用满——这个数只表示采样窗口里有 kernel 在跑。要区分「在算」和「在等内存」，得看 DCGM 的 SM active 与 DRAM active 两个 profiling 指标：前者低、后者高，才是解码阶段的形状。

**代价与征兆。** 这一站没有技术，只有一个模型。代价是它忽略了通信、调度和长尾请求；征兆是，如果某个现象三个矛盾都解释不了，它多半在第 4、5、6 站（调度、互联、平台），别硬套。三个矛盾本身只是同一个事实的三个投影：权重和键值缓存（Key-Value Cache，KV cache）都要常驻显存，容量是硬上限，这是显存矛盾；每 token 只做那么点运算，带宽却是固定的，这是带宽矛盾；出字一步一个来回，步数由输出长度决定，这是延迟矛盾。为什么恰好三个？一次请求要跑完，可能不够的只有三样量：同一时刻装得下的字节（容量）、每秒搬得动的字节（速率）、必须串行走完的步数（步数）。装不下、搬不快、等不及，再无第四样，任何一次服务卡住，代入的都是这三者之一。它们也不是三笔相加的预算：一步只出一个 token，一步的时间由带宽定，总时间就是步数乘每步时间；显存则决定能同时跑几个请求。所以显存翻倍、带宽也翻倍，吞吐是乘四，不是加一倍。

**容易走错的地方。** 看到 GPU 利用率 100% 就以为算力用满——解码时计算单元在等显存，利用率只说明有 kernel 在跑。觉得推理慢就加卡——解码的瓶颈是带宽，先分清首字慢还是出字慢。把预填充和解码当同一回事——它们的优化方向相反，一个要多给算力，一个要多给带宽和批。

**一句话检验：为什么解码阶段 GPU 的计算单元大部分时间在等内存？** 一句话复述：预填充吃算力，解码吃带宽，三个矛盾都是这一个事实的不同投影。下一站把这笔账算成一道除法：显存能同时装下几个人。

**延伸阅读。**

- [Transformer Inference Arithmetic](https://kipply.github.io/blog/transformer-inference-arithmetic/) —— 用 FLOPs 和内存带宽两个数，把预填充与解码的不对称完整推一遍；想自己复算 1 FLOP/byte 和 300 拐点的，从这篇开始。
- [NVIDIA：Mastering LLM Techniques: Inference Optimization](https://developer.nvidia.com/blog/mastering-llm-techniques-inference-optimization/) —— 一张名词地图，把批处理、KV 缓存、量化、投机解码串成一条线。
- [NVIDIA H100 数据表](https://resources.nvidia.com/en-us-tensor-core) —— 989 TFLOPS 与 3.35 TB/s 的出处，核对拐点数字时查它。
