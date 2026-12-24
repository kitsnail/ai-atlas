---
title: 第 2 站 算力单元
description: 算力峰值 = 乘加器数 × 频率 × 每指令乘加数；数值格式每窄一半，mma 的 k 就翻一倍，峰值跟着翻倍。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
张量核心（Tensor Core）不是逐数计算，而是一条指令算一个小矩阵块。**算力峰值 = 张量核心数 × 频率 × 每周期浮点运算数**；数值位宽每减半，`mma` 指令的 `k` 维翻倍，峰值同步翻倍，但形状不对齐就会无声回落到普通单元。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/compute-units.svg" alt="H100 Tensor Core 算力图：左侧对比 TF32 m16n8k8、FP16/BF16 m16n8k16、FP8 m16n8k32，显示位宽减半时 k 翻倍，每指令乘加数从 1024 增到 2048、4096；右侧阶梯标出 TF32 494.7、FP16/BF16 989.4、FP8 稠密 1978.9 TFLOPS，并把 2:4 稀疏单独标成加倍到 3957.8。" />
  <figcaption>图 1　左边数一条 mma 指令做多少乘加，右边再核对稠密与稀疏的峰值口径；阅读时先沿 tile 的 k 倍增，再沿阶梯的格式倍增。</figcaption>
</figure>

## 位宽每减半 k 就翻倍，峰值按乘法链级联

1 次乘加（FMA）计 2 次浮点运算（FLOPs）。在 PTX 里，FP16 矩阵乘加指令 `m16n8k16` 输出 16 × 8 块、求和长度 16，单条做 2048 次乘加（4096 FLOPs）；FP8 变为 `m16n8k32`（4096 次乘加），因位宽减半、同批乘加器塞进两倍数据（FP4 到 Blackwell 才引入）。

以 H100 SXM 为例（132 SM × 每 SM 4 个张量核心 = 528 个，单核每周期 512 次 FP16 FMA = 1024 FLOPs），全卡峰值是一条清晰的倍数链：

```text
稠密 FP16 峰值 = 528 × 1024 FLOPs/周期 × ~1.83 GHz ≈ 989.4 TFLOPS
对比普通 FP32  = 66.9 TFLOPS（不到张量核心 FP16 的 1/15）

白皮书倍数链：
TF32 494.7 → FP16/BF16 989.4 → FP8 稠密 1978.9 → FP8 2:4 稀疏 3957.8 TFLOPS
```

## 用 ncu 核对 Tensor 管线，确认矩阵乘真进了张量核心

改了低精度不代表自动走上快车道。用 Nsight Compute 采样单次 GEMM 启动，确认指令真的落进 Tensor Core：

```bash
ncu --section ComputeWorkloadAnalysis --launch-count 1 ./your_gemm
```

输出为管线利用率表，列出 Tensor、FMA、ALU、LSU 占各自峰值的百分比及实测每周期指令数（IPC）。

判读紧盯 `Tensor` 行：接近 0 说明矩阵乘回落到普通 ALU，按 989 TFLOPS 做的预算全部作废；接近满才说明格式与形状都命中张量核心路径。

## 低精度与稀疏用动态范围和形状对齐换吞吐

每往下压一档精度或开启稀疏，省出的硬件吞吐都要拿数值范围、剪枝约束或形状对齐去换：

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **FP16 + 损失缩放** | 峰值翻倍至 989.4 TFLOPS | 指数 5 位尾数 10 位，上限 65504，梯度易下溢或变 `inf` | 梯度变 0 或 `inf`，需靠 loss scaling 挪回区间 |
| **FP8（E4M3 / E5M2）** | `k` 翻倍至 32，稠密达 1978.9 TFLOPS | E4M3 范围小宜权重/激活，E5M2 精度低宜梯度 | 混用格式导致激活截断或梯度精度崩塌 |
| **2:4 结构化稀疏** | 在稠密峰值上再乘 2（FP8 达 3957.8） | 需先剪枝使一半权重为零且按固定位置成对出现 | 未做 2:4 剪枝，加速完全不生效 |
| **形状步长对齐** | 让编译器映射到 `mma` 指令 | `k` 非步长整数倍或 `m`/`n` 尾块过小会静默回落 | 不报错，但 `Tensor` 利用率跌到零头 |

:::caution[三个最容易踩的算力口径误判]
- **拿白皮书最低精度列当默认算力** → 那一列常叠加 2:4 稀疏，估算会虚高 2～4 倍（1978.9 既是 FP8 稠密也是 FP16 稀疏，3957.8 是 FP8 稀疏）。
- **以为改了 dtype 就自动提速** → 必须同时满足形状对齐且 kernel 映射到 `mma` 指令，否则静默退回普通 ALU。
- **把 2:4 稀疏当免费两倍加成** → 它以一半权重按固定成对位置剪枝为零为前提，没剪枝就没有加速。
:::

**一句话复述。** 一条 `mma` 指令算一个 `m16n8k` 小块，`k` 随位宽减半翻倍，峰值就是乘加器数 × 频率 × 每指令乘加数；格式再低，形状不对齐也走不进这条路径。

**自检：同一个 GEMM 切 BF16 与 FP8，形状对齐时实测 TFLOPS 之比应接近 2:1；若明显不到，怎么区分是形状回落还是格式没进张量核心？**

<details>
<summary>核对思路</summary>

跑 `ncu --section ComputeWorkloadAnalysis`：若 `Tensor` 管线利用率接近 0、FMA/ALU 偏高，说明根本没进张量核心或因尾块/步长不对齐回落普通指令；若 `Tensor` 满但仍不到 2:1，则检查是否落到 BF16 指令或被显存带宽卡住。

</details>

下一站：[第 3 站 内存层次](/explain/gpu/memory-hierarchy/)——算出来的数从哪来、搬一次要多久。

**延伸阅读。**

- [NVIDIA H100 架构白皮书](https://resources.nvidia.com/en-us-hopper-architecture/nvidia-h100-tensor-c) —— 表 1 给各格式的稠密与稀疏峰值，正文讲张量核心与 FP8；核对任何峰值口径时先查它。
- [FP8 Formats for Deep Learning](https://arxiv.org/abs/2209.05433) —— E4M3 与 E5M2 各自适合谁、为什么梯度用 E5M2；给 FP8 选格式时读第二节。
- [Mixed Precision Training](https://arxiv.org/abs/1710.03740) —— 损失缩放的出处；把训练切到 FP16 或 BF16 前读第三节。
