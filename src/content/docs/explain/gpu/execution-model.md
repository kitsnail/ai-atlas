---
title: 第 1 站 执行模型与占用率
description: SM 每周期只在发射 warp；占用率低就没人顶住几百周期的访存延迟，算力闲置，而利用率仍可能显示接近 100%。
stage: seedling
sidebar:
  order: 1
---

**你在哪。** 这个域只有三个数：每秒算多少次、每秒搬多少字节、装得下多少字节。这一站只碰第一个数的一半——不是算力有多大，而是一块流式多处理器（Streaming Multiprocessor，SM）拿到活之后，能不能把算力真的用出去。结论先说：填不满是常态。

图 1 把一个 SM 的发射路径、共享存储层、延迟隐藏和占用率瓶颈放在一起。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/execution-model.svg" alt="H100 SM 执行图：四个分区各有 scheduler、warp 队列和 FP32/INT32 与 Tensor Core 执行单元，下面共享 256 KB L1/shared（共享内存最高 228 KB）、50 MB L2 和 80 GB HBM；时间线显示 warp A 等待 HBM 时由 warp B、C、D 发射；资源条用寄存器占满 100% 说明最紧资源把 64 warp 上限压到示例中的 16 warp（25% 占用率）。" />
  <figcaption>图 1　先看每周期谁能发射，再看 HBM 等待期间由其他 warp 填空；底部算例说明寄存器如何成为占用率瓶颈。阅读时沿“分区 → 时间线 → 资源条”向下看。</figcaption>
</figure>

**三件必须记住的事。** 一是发射单位是 warp：32 个线程编成一组，走同一条指令（单指令多线程，Single-Instruction Multiple-Threads，SIMT），一条 warp 指令一次动 32 个数据。二是每个 SM 分成四个分区，每区一个调度器、一份寄存器、一组执行单元和张量核心，调度器每周期最多发一条 warp 指令，所以一个 SM 每周期最多 4 条——算力的上限就是这么乘出来的，第二站再往下拆。三是延迟必须靠并发盖住：一次高带宽内存（High Bandwidth Memory，HBM）访问是几百个周期的往返，按 1.8 GHz 算约 200–300 纳秒，这段时间里 SM 唯一能做的事是换一个 warp 发射。要让 3.35 TB/s 跑满，在途数据得有兆字节量级——3.35 TB/s 乘 0.3 微秒约 1 MB；一个 warp 一次搬 32 线程 × 16 字节 = 512 字节，就需要约两千个 warp 同时在途，而整卡最多 8448 个（132 个 SM × 64）。占用率说的就是这份余量：活跃 warp 数除以硬件上限 64。

能装多少 warp 不由你定，由三个资源里最紧的一项定：每 SM 65536 个 32 位寄存器（每线程最多 255 个）、256 KB L1/共享内存（共享内存最高可配 228 KB，余下归 L1）、2048 个线程。算一遍：一块 256 线程、每线程 128 个寄存器，一块就吃掉 256 × 128 = 32768 个寄存器，只放得下两块 = 512 线程 = 16 个 warp，占用率 16 ÷ 64 = 25%，线程数只用了四分之一。

要当场看这三项，敲：

```bash
ncu --section LaunchStats --section Occupancy --launch-count 1 ./your_kernel
```

LaunchStats 给 Block Size、Registers Per Thread 和 Waves Per SM；Occupancy 给 Theoretical Occupancy 与 Achieved Occupancy 两个百分比。前者是按上面三个资源算出来的上限，后者是真正跑出来的均值。两者差得远，通常是尾部效应：网格不是 SM 数的整数倍，最后一波只剩几个块，空出来的 SM 把均值拉低。官方文档对这两个数差距大的解释就是「负载高度不均」。

**代价与征兆。** 占用率低的直接症状是延迟暴露、SM 空转，但 `utilization.gpu` 仍可能显示 100%——它只表示采样窗口里有 kernel 在跑，不等于算满。反方向的代价更隐蔽：为了凑占用率把每线程寄存器压得很低，变量放不下就溢出到本地内存（local memory），而本地内存物理上位于显存、要过 L1 和 L2，省下的寄存器换成了额外的搬运，越调越慢。

**容易走错的地方。** 把占用率当性能指标——它是上限不是结果，访存密集的 kernel 到 60% 可能已经打满带宽，计算密集的才需要更高。用 `nvidia-smi` 的利用率判断算力用满没有——得看 SM active 与 DRAM active 两个 profiling 指标。以为块开大就多占 warp——每 SM 上限是 2048 线程、64 个 warp，块从 128 改到 512 只是块数少了，warp 总数不变，真正变的是每块要多少资源、以及波数。

**一句话检验：把 block size 从 128 改到 512，占用率变了，吞吐不一定跟着变——哪一个先饱和？**

**一句话复述：** SM 每周期只在发射 warp，warp 不够就盖不住几百周期的访存延迟；占用率量的是这份余量，卡住它的是寄存器、共享内存、线程块大小里最紧的那一个。下一站把一条 warp 指令拆开，看它一次到底做了多少次乘加。

**延伸阅读。**

- [CUDA C++ Programming Guide](https://docs.nvidia.com/cuda/cuda-programming-guide/) —— warp 与 SIMT、每 SM 的 warp 上限、本地内存与溢出的定义都在这里；想自己把占用率算准的时候读编程模型与硬件实现两章。
- [Nsight Compute 用户手册](https://docs.nvidia.com/nsight-compute/NsightCompute/index.html) —— LaunchStats 与 Occupancy 两节的字段含义；第一次跑 ncu、看不懂那两行百分比时对照着看。
- [How to Scale Your Model · GPU 一章](https://jax-ml.github.io/scaling-book/gpus/) —— 把 SM、warp、带宽摊成跨代对照表；做容量与并行估算时当查表用。
