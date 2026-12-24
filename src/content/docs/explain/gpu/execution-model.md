---
title: 第 1 站 执行模型与占用率
description: SM 每周期只在发射 warp；占用率低就没人顶住几百周期的访存延迟，算力闲置，而利用率仍可能显示接近 100%。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
GPU 只有算力、带宽、容量三个数。流式多处理器（SM）填不满是常态：它靠切换 **warp** 盖住数百周期访存延迟，而**占用率**由寄存器、共享内存和线程上限中最紧一项锁死。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/execution-model.svg" alt="H100 SM 执行图：四个分区各有 scheduler、warp 队列和 FP32/INT32 与 Tensor Core 执行单元，下面共享 256 KB L1/shared（共享内存最高 228 KB）、50 MB L2 和 80 GB HBM；时间线显示 warp A 等待 HBM 时由 warp B、C、D 发射；资源条用寄存器占满 100% 说明最紧资源把 64 warp 上限压到示例中的 16 warp（25% 占用率）。" />
  <figcaption>图 1　先看每周期谁能发射，再看 HBM 等待期间由其他 warp 填空；底部算例说明寄存器如何成为占用率瓶颈。阅读时沿“分区 → 时间线 → 资源条”向下看。</figcaption>
</figure>

## SM 靠切换 warp 盖住数百周期访存延迟

SM 的最小发射单位是 **warp**：32 个线程编成一组执行同一条指令（SIMT），一条指令一次处理 32 个数据。每个 SM 分四个分区，每区配一个调度器、寄存器、执行单元和张量核心，每周期最多发 4 条 warp 指令。

一次高带宽内存（HBM）访问需几百周期（1.8 GHz 下约 200～300 ns）。等待期间 SM 只能换其他 warp 发射，想打满 3.35 TB/s 带宽必须靠足够多的在途 warp：

```text
在途数据需求 = 3.35 TB/s × 0.3 μs ≈ 1 MB
单 warp 一次搬运 = 32 线程 × 16 字节 = 512 字节
所需在途 warp ≈ 1 MB ÷ 512 字节 ≈ 2000 个（整卡上限 132 SM × 64 = 8448 个）
```

占用率（Occupancy）衡量的就是这份延迟隐藏余量：**活跃 warp 数 ÷ 单 SM 硬件上限（64）**。

## 占用率由寄存器、共享内存与线程上限中最紧一项锁死

单 SM 能常驻多少 warp，不取决于你的意愿，而取决于三项硬件上限里最先撞墙的那一项：

- **寄存器**：每 SM 65536 个 32 位寄存器（单线程最多 255 个）。
- **片上存储**：每 SM 256 KB L1/共享内存（共享内存最高可配 228 KB，余下归 L1）。
- **线程槽位**：每 SM 最多 2048 线程（即 64 个 warp）。

以每块 256 线程、单线程占 128 寄存器为例，寄存器会直接把占用率压到四分之一：

```text
单块寄存器 = 256 × 128 = 32768 → 单 SM 仅放 2 块（512 线程 = 16 warp）
理论占用率 = 16 ÷ 64 = 25%
```

## 用 ncu 拆开理论与实测占用率，别信 utilization.gpu

当场核对资源瓶颈与真实并发，用 Nsight Compute 只读采样单次 kernel 启动：

```bash
ncu --section LaunchStats --section Occupancy --launch-count 1 ./your_kernel
```

`LaunchStats` 输出 Block Size、Registers Per Thread 与 Waves Per SM；`Occupancy` 给出 `Theoretical Occupancy`（三项资源算出的理论上限）和 `Achieved Occupancy`（实测均值）。

两者差距悬殊，官方定义为「负载高度不均」，常见诱因是尾部效应：网格块数不是 SM 数的整数倍，最后一波只剩少量块，空转的 SM 拉低均值。

## 强压资源凑占用率会反手把数据逼出片上

盲目凑高占用率常适得其反，四类动作的取舍与失效信号如下：

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **压低寄存器** | 放进更多 warp、提理论占用率 | 变量溢出到本地内存（物理在显存，过 L1/L2） | 占用率涨了，耗时反增、带宽打满 |
| **增大 Block Size** | 减块数、利块内共享 | 不破 2048 线程上限，仅改资源与波数 | 单块过大导致每 SM 只放 1 块、占用率反降 |
| **网格对齐 SM 数** | 消除最后一波尾部效应 | 启动与调度开销略增 | Achieved 仍远低于 Theoretical |
| **盯 `utilization.gpu`** | 看卡上有无进程在跑 | 仅表示采样窗有 kernel，不代表算满 | 显示 100%，SM active 与 DRAM active 偏低 |

:::caution[三个最容易踩的占用率误判]
- **把占用率当性能指标** → 它是余量而非结果；访存密集到 60% 可能已打满带宽，计算密集才需更高。
- **用 `nvidia-smi` 利用率判算满** → 它只看窗口内有无 kernel，真实饱和度看 SM active 与 DRAM active。
- **以为块开大就多占 warp** → 每 SM 锁死 2048 线程、64 warp；128 改 512 只减块数，真变的是资源与波数。
:::

**一句话复述。** SM 靠发射 warp 盖住数百周期访存延迟，占用率量的是这份余量，卡住它的是寄存器、共享内存与线程上限中最紧一项。

**自检：把 Block Size 从 128 改到 512，占用率变了，吞吐却不一定变——哪一个先饱和？**

<details>
<summary>核对思路</summary>

看带宽还是算力先饱和：访存密集 kernel 在 60% 占用率时若已打满 HBM 带宽，改块大小提占用率不会增吞吐；若单块撞上寄存器或共享内存上限，反会压低并发、暴露延迟。

</details>

下一站：[第 2 站 算力单元](/explain/gpu/compute-units/)——把一条 warp 指令拆开，看它一次做多少次乘加。

**延伸阅读。**

- [CUDA C++ Programming Guide](https://docs.nvidia.com/cuda/cuda-programming-guide/) —— warp、SIMT、每 SM warp 上限与本地内存溢出定义；算占用率时读编程模型与硬件实现两章。
- [Nsight Compute 用户手册](https://docs.nvidia.com/nsight-compute/NsightCompute/index.html) —— LaunchStats 与 Occupancy 字段含义；跑 ncu 对照查。
- [How to Scale Your Model · GPU 一章](https://jax-ml.github.io/scaling-book/gpus/) —— SM、warp、带宽跨代对照表；做容量与并行估算时查。
