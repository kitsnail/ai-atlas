---
title: 第 1 站 三个矛盾的物理来源
description: 预填充吃算力，解码吃带宽；两者不对称，显存、带宽、延迟三个矛盾都从这里长出来。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
一块 GPU 跑推理，算力常常闲着不是实现差，而是物理约束：**预填充（prefill）吃算力，解码（decode）吃显存带宽**。显存放不下、带宽喂不饱、延迟等不起，全是这一个不对称长出来的。
:::

## 预填充吃算力，解码吃带宽

一次推理请求分两个阶段，瓶颈落点完全相反：

| 阶段 | 做什么 | 计算特征 | 瓶颈 |
| --- | --- | --- | --- |
| **预填充（prefill）** | 把整段输入一次并行算完 | 计算密集，矩阵乘随输入长度放大 | 算力（FLOPS） |
| **解码（decode）** | 每步只生成 1 个 token | 访存密集，每步重读全部权重 | 显存带宽（HBM） |

解码每生成一个 token，都要把全部权重从显存（高带宽内存，High Bandwidth Memory，HBM）读一遍。每个参数只做一次乘加（2 FLOP），半精度浮点（FP16）读它却要 2 字节：

```text
解码算术强度 = 2 FLOP ÷ 2 字节 = 1 FLOP/byte
H100 拐点    = 989 TFLOPS ÷ 3.35 TB/s ≈ 300 FLOP/byte
```

算术强度（arithmetic intensity）只有 `1`，比 H100 的算力拐点 `300` 小了两个数量级以上。因此解码时 GPU 计算单元大部分时间都在干等显存搬数据，而不是在算。

## 为什么只看 nvidia-smi 会被骗

在推理服务节点上执行：

```bash
nvidia-smi --query-gpu=utilization.gpu,utilization.memory,memory.used --format=csv
```

看到 `utilization.gpu` 接近 `100%`、显存也占满，**不代表算力用满**——这个值只表示采样窗口里有 kernel 在跑，哪怕它在等内存也会显示高占用。

要真正区分“在算”还是“在等内存”，必须看 Data Center GPU Manager（DCGM）的 `SM active` 与 `DRAM active` 两项 profiling 指标：前者低、后者高，才是解码阶段的真实形状。

## 为什么恰好是显存、带宽、延迟三个矛盾

一次请求要跑完，物理上可能不够的只有三样量——**容量、速率、步数**，再无第四样：

| 矛盾 | 物理受限量 | 线上卡住的表现 |
| --- | --- | --- |
| **显存矛盾** | 容量（同一时刻装得下的字节） | 权重 + 键值缓存（Key-Value Cache，KV cache）常驻显存，决定并发硬上限 |
| **带宽矛盾** | 速率（每秒搬得动的字节） | 每步读权重的固定开销撞上 HBM 带宽墙，决定单步出字耗时 |
| **延迟矛盾** | 步数（必须串行走完的步数） | 一步只能出 1 个 token，总耗时 = 输出步数 × 每步耗时 |

这三个量不是简单相加，而是存在边界切换：

- **权重读取主导、并发被显存硬卡住且未触及算力拐点**：显存与带宽同时翻倍，吞吐近似吃满乘积（接近 ×4）。
- **长上下文 KV 读取主导或进入算力受限区**：批翻倍同时每步读字节数也翻倍，吞吐只随带宽或算力线性增长。

如果线上某个现象三个矛盾都解释不了，它多半落在调度、互联或平台层（第 4、5、6 站），不要往单卡物理模型上硬套。

:::caution[三个最容易踩的误判]
- **GPU 利用率 100% = 算力用满** → 解码时计算单元在等显存，利用率只说明有 kernel 在跑。
- **推理慢就加卡** → 解码瓶颈在带宽，先分清首字慢还是出字慢再决定加不加卡。
- **把预填充和解码当同一回事** → 两者优化方向相反，一个要多给算力，一个要多给带宽和批。
:::

**自检：为什么解码阶段 GPU 的计算单元大部分时间在等内存？**  
下一站：[第 2 站 显存预算](/explain/inference/memory-budget/)——把“装不下”算成一道除法，得出单卡能同时服务几个人。

**延伸阅读。**

- [Transformer Inference Arithmetic](https://kipply.github.io/blog/transformer-inference-arithmetic/) —— 用 FLOPs 和内存带宽把预填充与解码的不对称完整推一遍；复算 1 FLOP/byte 与 300 拐点时读它。
- [NVIDIA：Mastering LLM Techniques: Inference Optimization](https://developer.nvidia.com/blog/mastering-llm-techniques-inference-optimization/) —— 把批处理、KV 缓存、量化、投机解码串成一条线的名词地图。
- [NVIDIA H100 数据表](https://resources.nvidia.com/en-us-tensor-core) —— 989 TFLOPS 与 3.35 TB/s 的出处，核对拐点数字时查它。
