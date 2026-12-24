---
title: 第 1 站 三个矛盾的物理来源
description: 预填充吃算力、解码吃显存带宽，H100 稠密拐点约 148 FLOP/byte；显存、带宽、延迟三个矛盾全从这一不对称长出来。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
单卡推理算力闲置并非实现差，而是物理不对称：**预填充（Prefill）吃算力，解码（Decode）吃高带宽内存（High Bandwidth Memory，HBM）带宽**。显存放不下、带宽喂不饱、延迟等不起，全从这里长出来。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/roofline.svg" alt="H100 推理屋顶线模型：展示 3.35 TB/s 带宽斜坡、494.5 TFLOPS 稠密算力平顶、148 FLOP/byte 拐点，以及单请求解码、批解码与预填充的位置" />
  <figcaption>图 1　H100 屋顶线（Roofline）：单请求解码钉在斜坡左端带宽区，长输入预填充卡在右侧算力平顶。</figcaption>
</figure>

## 预填充吃算力，解码吃显存带宽

一次推理请求分两个阶段，硬件瓶颈落点完全相反：

| 阶段 | 做什么 | 计算特征 | 瓶颈 |
| --- | --- | --- | --- |
| **预填充（Prefill）** | 并行算完整段输入 | 计算密集，矩阵乘随输入长度放大 | 算力（FLOPS） |
| **解码（Decode）** | 每步只出 1 个 token | 访存密集，每步重读全部权重 | 显存带宽（HBM） |

以 8B 半精度浮点（BF16，每参数 2 字节）模型为例，单请求解码每步读完 `16 GB` 权重，每参数仅做 1 次乘加（`2 FLOP`）。分子分母的参数量 `N` 约掉，**8B 与 70B 单请求解码算术强度都是 1**：

```text
单请求解码算术强度 = (2 × N FLOP) ÷ (2 × N byte) = 2 FLOP ÷ 2 byte = 1 FLOP/byte
H100 SXM 稠密拐点  = 494.5 TFLOPS ÷ 3.35 TB/s ≈ 148 FLOP/byte
```

H100 SXM 的 BF16/FP16 **稠密（Dense）峰值算力是 `494.5 TFLOPS`**（宣传表常见的 `989 TFLOPS` 含 2:4 结构化稀疏，线上稠密推理必须折半，硬件细节见 [GPU 内存层次](/explain/gpu/memory-hierarchy/)）。因 `1 << 148`，单请求解码超 99% 算力都在等 HBM 搬权重。

换卡只改拐点高低，不改这一物理关系。主流推理卡稠密拐点对照：

| 型号 | BF16 稠密算力 | 显存与 HBM 带宽 | 拐点（FLOP/byte） | 推理画像 |
| --- | --- | --- | --- | --- |
| **H100 SXM** | `494.5 TFLOPS` | `80 GB, 3.35 TB/s` | `~148` | 算力带宽均衡，需凑大批量喂饱算力 |
| **A100 SXM** | `312 TFLOPS` | `80 GB, 2.0 TB/s` | `~156` | 算力带宽同降，瓶颈形态与 H100 相近 |
| **H20** | `148 TFLOPS` | `96 GB, 4.0 TB/s` | `~37` | 带宽反超 H100 但算力仅三成，天生适合解码却怕长预填充 |

## nvidia-smi 的 100% 只代表有核在跑，不代表算力吃满

在推理节点上跑只读观测：

```bash
nvidia-smi --query-gpu=utilization.gpu,utilization.memory,memory.used --format=csv
```

输出为三列采样值；即便 `utilization.gpu` 逼近 `100%`、显存占满，也只代表采样窗口有 kernel 在跑，流式多处理器（Streaming Multiprocessor，[SM](/explain/gpu/compute-units/)）干等 HBM 时同样报满。

要区分“真在算”还是“在等内存”，必须看数据中心 GPU 管理器（Data Center GPU Manager，DCGM）的 profiling 指标：`SM active` 低、`DRAM active` 高，才是解码撞带宽墙的真实形态。

## 容量、速率、步数三道物理墙长出整张地图

单卡跑完一次推理，物理上会耗尽的只有三样量——**容量、速率、步数**，它们各自长出一个核心矛盾：

| 矛盾 | 物理受限量 | 线上卡住的表现 |
| --- | --- | --- |
| **显存矛盾** | 容量（同刻可装字节） | 权重 + 键值缓存（Key-Value Cache，KV 缓存，保存历史 token 键值免于每步重算）常驻显存，卡死并发上限 |
| **带宽矛盾** | 速率（每秒可搬字节） | 每步搬权重撞上 HBM 带宽墙，卡死单步出字耗时 |
| **延迟矛盾** | 步数（必须串行的步数） | 自回归每步仅出 1 个 token，总耗时 = 输出步数 × 每步耗时 |

三道墙解释不了的异常多落在调度、互联或平台层（第 4～6 站），不要硬套单卡物理模型。

:::caution[三个最容易踩的物理误判]
- **GPU 利用率 100% = 算力吃满** → 解码时 SM 在等显存，高占比只说明采样窗口有 kernel 驻留。
- **拿 989 TFLOPS 算拐点** → 这是含 2:4 稀疏的标称值；线上稠密推理必须折半按 `494.5 TFLOPS` 算。
- **把预填充和解码混为一谈、慢就加卡** → 两者优化方向相反，先分清首字慢（吃算力）还是出字慢（吃带宽）再决定选卡。
:::

**一句话复述。** 预填充撞算力平顶，解码卡在带宽斜坡；容量、速率、串行步数三道物理墙，决定了后面五站的全部解法。

**自检：把单请求解码从 H100（3.35 TB/s）迁到 H20（4.0 TB/s），出字速度会变快还是变慢？若换成 32K 长输入预填充呢？**

<details>
<summary>核对思路</summary>

单请求解码算术强度仅 1 FLOP/byte，远低于 H20 的 37 拐点，纯看显存带宽，H20（4.0 TB/s）反而比 H100 略快；但 32K 预填充处于算力平顶区，H20 稠密算力（148 TFLOPS）不到 H100 的三成，首字会明显变慢。

</details>

下一站：[第 2 站 显存预算](/explain/inference/memory-budget/)——先把“装不下”算成一道除法，得出单卡能同时服务几个人。

**延伸阅读。**

- [Transformer Inference Arithmetic](https://kipply.github.io/blog/transformer-inference-arithmetic/) —— 用 FLOPs 与带宽推演预填充和解码的不对称，复算 1 FLOP/byte 时读它。
- [NVIDIA：Mastering LLM Techniques: Inference Optimization](https://developer.nvidia.com/blog/mastering-llm-techniques-inference-optimization/) —— 串联批处理、KV 缓存、量化与投机解码的推理优化全貌。
- [NVIDIA H100 数据表](https://resources.nvidia.com/en-us-tensor-core) —— 稠密 494.5 TFLOPS（稀疏 989 TFLOPS）与 3.35 TB/s 的原始出处。
