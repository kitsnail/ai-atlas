---
title: 第 6 站 功耗与可靠性
description: 三个数都是标称值：功耗墙先把频率打折，ECC 可纠正计数是前兆，XID 决定该重启进程还是换卡。
stage: seedling
sidebar:
  order: 6
---

**你在哪。** 前五站都在花算力、带宽、容量三个数，这一站是收税的一方。三个数都是铭牌值，兑现多少看两本账：功耗与温度先把频率打折，ECC（Error Correcting Code，错误纠正码）与错误编号再决定卡还能不能用。

**三件必须记住的事。** 一是功耗墙先降频，算力按频率线性缩水。TDP（Thermal Design Power，热设计功耗）是上限不是常态：H100 SXM 的 700 W 是配置上限，供电不足或进风过热时，SW Power Cap 与 HW Thermal Slowdown 轮流压低 SM 频率；同 kernel、同占用率下，频率掉一成，算力掉一成。机柜口径要分清：8 卡 H100 服务器里 8×700 W GPU 为 5.6 kW，加上双路 CPU、NVSwitch、内存、网卡、风扇与电源损耗，官方满载标称约 10.2 kW；16 台、128 卡约 163.2 kW。这是铭牌相加的装机容量，用于配电与制冷设计，不是实测功耗——实测要读 PDU 或电源遥测。二是 ECC 分两级。单比特错误由硬件纠正，计数上涨；双比特错误不可纠正，导致进程失败、内存页或行重映射。`Volatile` 记本次驱动加载以来，`Aggregate` 是终身累计；可纠正计数持续上涨是不可纠正的前兆，看增速不看单次大数。三是 XID 是驱动错误编号，处置分三类：应用侧（重启进程）、可恢复（重置卡）、硬件侧（换卡），具体对应以官方表为准。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/power-reliability.svg" alt="GPU 功耗与可靠性图：上方展示功耗与热降频按频率折算算力及 TDP 与实测口径；中部展示 ECC 演进与 Volatile/Aggregate；下方将 XID 分流为重启进程、重置 GPU 或换卡。" />
  <figcaption>图 1　功耗先按频率给算力打折，ECC 观察错误演化，XID 决定重启进程、重置 GPU 还是换卡。</figcaption>
</figure>

这两笔账各有一条命令，形态完全不同：

```bash
nvidia-smi -q -d PERFORMANCE
nvidia-smi -q -d ECC,RETIRED_PAGES,ROW_REMAPPER
```

第一条给出两段：一段是当前性能状态，形如 `P0`；一段是 `Clocks Event Reasons`，每个原因一行，后面跟 `Active` 或 `Not Active`，新一点的驱动还会给每个原因配一个累计计数器。判读看满载时刻：`SW Power Cap` 为 `Active`，说明这块卡此刻拿不到标称频率，按峰值算的预算要整体打折；全部 `Not Active`，才说明频率跑到了上限。第二条给出 `Volatile` 与 `Aggregate` 两栏，每栏下面按静态随机存取存储器（Static Random-Access Memory，SRAM）与动态随机存取存储器（Dynamic Random-Access Memory，DRAM）分可纠正、不可纠正计数，再往下是退休页与行重映射（含 `Pending`，要重置后才生效）。判读靠差值不靠绝对值：隔一小时采两次，看 `Aggregate` 的可纠正数涨了多少；`Volatile` 在 Linux 上会随驱动卸载清零，所以它显示 0 不代表没发生过。

**代价与征兆。** 满载时当前 SM 频率低于最大值，是最直接的征兆，所有按峰值写的容量估算都得跟着往下调。可纠正 ECC 缓慢上涨时，吞吐先小幅下滑，人往往察觉不到；等到不可纠正错误出现，作业当场崩，行重映射之后可用容量还会少一点。XID 则表现为进程退出、卡从总线上消失、或整个节点掉线——三者对应的处置完全不同。

**容易走错的地方。** 用白皮书峰值做容量规划，不按实际频率折算，机柜温度一高，估算全偏。见 XID 就重启，不分应用侧与硬件侧。把装机容量那类数字当作实测功耗，拿去算电费或算能效比。以及把 `Volatile` 全零当成健康证明——驱动一卸载，那栏就归零了。

**一句话检验：满载跑十分钟，`SW Power Cap` 是 `Active` 还是 `Not Active`？如果一直是 `Active`，当前 SM 频率相对最大值掉了几成，按峰值算的预算该怎么折算？** 一句话复述：功耗墙按频率收税，ECC 按错误收税，XID 决定这张卡是重启进程、重置还是报废。回到全图：SM 发射，Tensor Core 计算，HBM 供数，NVLink 借卡，MIG 切分，功耗与 ECC 收税。

**延伸阅读。**

- [NVIDIA Xid 错误表](https://docs.nvidia.com/deploy/xid-errors/latest/index.html) —— 编号、成因与建议动作的官方对应；看到编号先查它，再决定重启还是换卡。
- [nvidia-smi 文档](https://docs.nvidia.com/deploy/nvidia-smi/) —— `-d PERFORMANCE` 与 `-d ECC,RETIRED_PAGES,ROW_REMAPPER` 每段的字段定义，含 `Volatile` 在 Linux 上的清零条件；写解析脚本前读。
- [NVIDIA Hopper 架构白皮书](https://resources.nvidia.com/en-us-hopper-architecture/nvidia-h100-tensor-c) —— 700 W 配置与各格式峰值的原始口径；核对某个数字是不是带稀疏加成时读。
