---
title: 第 6 站 功耗与可靠性
description: 三个数都是标称值：功耗墙先把频率打折，ECC 可纠正计数是前兆，XID 决定该重启进程还是换卡。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
算力、带宽、容量都是铭牌值，线上能兑现多少由两本账决定：**功耗墙先按频率线性折算算力**，**ECC 增速预警硬件退化**，**XID 决定重启进程、重置卡还是换卡**。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/power-reliability.svg" alt="GPU 功耗与可靠性图：上方展示功耗与热降频按频率折算算力及 TDP 与实测口径；中部展示 ECC 演进与 Volatile/Aggregate；下方将 XID 分流为重启进程、重置 GPU 或换卡。" />
  <figcaption>图 1　功耗先按频率给算力打折，ECC 观察错误演化，XID 决定重启进程、重置 GPU 还是换卡。</figcaption>
</figure>

## 功耗墙按频率线性折算算力，装机容量不是实测功耗

前五站都在花算力、带宽与容量三个数，这一站是收税的一方。热设计功耗（Thermal Design Power，TDP）是配置上限而非运行常态，供电不足或进风过热时，降频会直接削薄实际算力：

```text
同 kernel 同占用率：实际算力 ∝ 当前 SM 频率 ÷ 标称 SM 频率（频率掉一成，算力掉一成）
8 卡 H100 服务器：8 × 700 W GPU = 5.6 kW；加双路 CPU、NVSwitch、内存、网卡、风扇与电源损耗 ≈ 10.2 kW
16 台（128 卡）：16 × 10.2 kW ≈ 163.2 kW（铭牌装机容量，用于配电与制冷设计；实测读 PDU 或电源遥测）
```

H100 SXM 的 700 W 是单卡上限，满载遇到 `SW Power Cap` 或 `HW Thermal Slowdown` 时，SM 频率被压低，所有按白皮书峰值写的容量估算都得同步往下调。

## 满载查降频原因，ECC 看终身累计的增速

功耗降频与错误纠正码（Error Correcting Code，ECC）各对应一条只读命令，输出形态与判读口径完全不同：

```bash
nvidia-smi -q -d PERFORMANCE
nvidia-smi -q -d ECC,RETIRED_PAGES,ROW_REMAPPER
```

第一条返回当前性能状态（如 `P0`）和 `Clocks Event Reasons`（逐项标 `Active` / `Not Active`，新版驱动附累计计数）。满载时 `SW Power Cap` 为 `Active` 说明拿不到标称频率；全部 `Not Active` 才算跑满上限。

第二条分 `Volatile`（本次驱动加载起，Linux 卸载驱动即清零）与 `Aggregate`（终身累计）两栏，按 SRAM / DRAM 列出可纠正与不可纠正计数，下方附退休页与行重映射（含需重置才生效的 `Pending`）。判读靠差值：隔一小时采两次，看 `Aggregate` 可纠正增速。

## 功耗、ECC 与 XID 各管一道收税与处置边界

三条机制分别管算力折损、显存退化与故障分流，征兆与代价各不相同：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **功耗 / 热降频** | 守住供电与温度上限 | 压低 SM 频率，算力按比例缩水 | 满载 `SW Power Cap` / `HW Thermal Slowdown` 为 `Active` |
| **ECC 单比特纠正** | 硬件自动修单比特错，保作业不断 | 纠错开销致吞吐小幅下滑 | `Aggregate` 可纠正计数隔小时持续上涨 |
| **ECC 双比特与行重映射** | 检测不可纠正错并屏蔽坏页或坏行 | 进程当场崩，重映射后可用显存略减 | 不可纠正计数非零、`ROW_REMAPPER` 出现 `Pending` |
| **XID 错误分流** | 驱动用错误编号定位故障归属 | 误判会把硬件坏卡拖成反复重试 | 进程退出（应用侧）、卡丢总线（可恢复）或节点掉线（硬件侧） |

XID 具体编号对应重启进程、重置卡还是换卡，须先查 NVIDIA 官方表再动手。

:::caution[四个最容易踩的功耗与可靠性误判]
- **直接拿白皮书峰值做容量规划** → 没按实际频率折算，机柜温度一高估算全偏。
- **把装机容量当实测功耗算电费** → 10.2 kW / 163.2 kW 是配电与制冷设计口径，实测必须读 PDU 或电源遥测。
- **把 `Volatile` 全零当成卡健康** → Linux 卸载驱动就会清零该栏，健康判读要看 `Aggregate` 增速。
- **见 XID 一律重启进程** → XID 分应用侧、可恢复、硬件侧三类，硬件侧不换卡只会反复炸作业。
:::

**一句话复述。** 功耗墙按频率收税，ECC 按错误收税，XID 决定重启进程、重置还是换卡；回到全图：SM 发射，Tensor Core 计算，HBM 供数，NVLink 借卡，MIG 切分，功耗与 ECC 收税。

**自检：满载跑十分钟，`SW Power Cap` 一直是 `Active`，且当前 SM 频率比最大值低两成，按峰值算的算力预算该怎么折算？**

<details>
<summary>核对思路</summary>

同 kernel 同占用率下算力随 SM 频率线性缩水，频率低两成则可用算力预算同步打八折，并需排查供电上限或机柜进风散热。

</details>

下一站：[专题：GPUDirect RDMA 为什么要绕开主机内存](/explain/gpu/gpudirect-rdma/)——单机六站收齐后，看跨机通信如何绕过主机内存中转；也可直接走[附录的三条路线](/explain/gpu/appendix/)。

**延伸阅读。**

- [NVIDIA Xid 错误表](https://docs.nvidia.com/deploy/xid-errors/latest/index.html) —— 编号、成因与建议动作的官方对应；看到编号先查它，再决定重启还是换卡。
- [nvidia-smi 文档](https://docs.nvidia.com/deploy/nvidia-smi/) —— `-d PERFORMANCE` 与 `-d ECC,RETIRED_PAGES,ROW_REMAPPER` 字段定义，含 `Volatile` 清零条件。
- [NVIDIA Hopper 架构白皮书](https://resources.nvidia.com/en-us-hopper-architecture/nvidia-h100-tensor-c) —— 700 W 配置与各格式峰值的原始口径。
