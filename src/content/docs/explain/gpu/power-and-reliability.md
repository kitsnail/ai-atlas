---
title: 第 6 站 功耗与可靠性
description: 三个数都是标称值：功耗墙先把频率打折，ECC 可纠正计数是前兆，XID 决定该重启进程还是换卡。
stage: seedling
sidebar:
  order: 6
---

**你在哪。** 前五站都在花那三个数：算力、带宽、容量。这一站是收税的一方。三个数都是铭牌值，兑现多少要看两本账——功耗与温度先把频率打折，错误纠正码（Error Correcting Code，ECC）与错误编号再决定这张卡还能不能用。满载时看到的每一个性能数字，都是打完折之后的结果。

**三件必须记住的事。** 一是功耗墙先降频，算力按频率线性缩水。热设计功耗（Thermal Design Power，TDP）是上限不是常态：H100 SXM 的 700 W 是配置上限，电源配比不够或进风温度到顶，软件功耗封顶（SW Power Cap）与硬件热降频（HW Thermal Slowdown）就轮流把 SM 频率压下去；同一 kernel、同一占用率下，频率掉一成，算力掉一成，没有非线性救场。机柜这一级的数字要分清口径：一台 8 卡机器的 8 乘 700 W 是 5.6 kW，加上两颗 CPU、四颗 NVSwitch、网卡与风扇约 2.65 kW，整机约 8.25 kW；16 台、128 张卡，约 132 kW。这是把铭牌相加得到的装机容量，用于配电与制冷设计，不是实测功耗——实测要读 PDU 或电源遥测，两者常常差出可观的一截。二是 ECC 分两级。单比特错误由硬件自动纠正，数据不损坏，但计数会涨；双比特错误只能检测不能纠正，结果是进程失败、内存页或行被重映射。`Volatile` 计数器记的是本次驱动加载以来，`Aggregate` 是终身累计；可纠正计数持续上涨是可纠正错误走向不可纠正的前兆，但单个大数字本身不说明问题，要看增速。三是 XID 是驱动报出的错误编号，处置分三类：应用侧（进程非法访问，重启进程即可）、可恢复（需要重置这张卡）、硬件侧（换卡）。三类混在一起重启，重启十次也换不来结论；官方表按成因分组，编号与处置的对应关系以它为准。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/power-reliability.svg" alt="GPU 功耗与可靠性图：上方把 SW Power Cap 或 HW Thermal Slowdown 造成的频率下降按比例折算为算力下降，并区分 H100 SXM 700 W TDP 配置上限与 PDU 或电源遥测的实测功耗；中部串起可纠正 ECC、退休页或行重映射、不可纠正错误及 Volatile/Aggregate 计数；下方将 XID 分流为重启进程、重置 GPU 或换卡。阅读提示：先沿频率与功耗关系折算预算，再按 ECC 增速和 XID 成因选择动作。" />
  <figcaption>图 1　功耗先按频率给算力打折，ECC 观察错误演化，XID 决定重启进程、重置 GPU 还是换卡。</figcaption>
</figure>

这两笔账各有一条命令，形态完全不同：

```bash
nvidia-smi -q -d PERFORMANCE
nvidia-smi -q -d ECC
```

第一条给出两段：一段是当前性能状态，形如 `P0`；一段是 `Clocks Event Reasons`，每个原因一行，后面跟 `Active` 或 `Not Active`，新一点的驱动还会给每个原因配一个累计计数器。判读看满载时刻：`SW Power Cap` 为 `Active`，说明这块卡此刻拿不到标称频率，按峰值算的预算要整体打折；全部 `Not Active`，才说明频率跑到了上限。第二条给出 `Volatile` 与 `Aggregate` 两栏，每栏下面按静态随机存取存储器（Static Random-Access Memory，SRAM）与动态随机存取存储器（Dynamic Random-Access Memory，DRAM）分可纠正、不可纠正计数，再往下是退休页与行重映射（含 `Pending`，要重置后才生效）。判读靠差值不靠绝对值：隔一小时采两次，看 `Aggregate` 的可纠正数涨了多少；`Volatile` 在 Linux 上会随驱动卸载清零，所以它显示 0 不代表没发生过。

**代价与征兆。** 满载时当前 SM 频率低于最大值，是最直接的征兆，所有按峰值写的容量估算都得跟着往下调。可纠正 ECC 缓慢上涨时，吞吐先小幅下滑，人往往察觉不到；等到不可纠正错误出现，作业当场崩，行重映射之后可用容量还会少一点。XID 则表现为进程退出、卡从总线上消失、或整个节点掉线——三者对应的处置完全不同。

**容易走错的地方。** 用白皮书峰值做容量规划，不按实际频率折算，机柜温度一高，估算全偏。见 XID 就重启，不分应用侧与硬件侧。把装机容量那类数字当作实测功耗，拿去算电费或算能效比。以及把 `Volatile` 全零当成健康证明——驱动一卸载，那栏就归零了。

**一句话检验：满载跑十分钟，`SW Power Cap` 是 `Active` 还是 `Not Active`？如果一直是 `Active`，当前 SM 频率相对最大值掉了几成，按峰值算的预算该怎么折算？** 一句话复述：功耗墙按频率收税，ECC 按错误收税，XID 决定这张卡是重启进程、重置还是报废。回到全图：SM 发射，Tensor Core 计算，HBM 供数，NVLink 借卡，MIG 切分，功耗与 ECC 收税。

**延伸阅读。**

- [NVIDIA Xid 错误表](https://docs.nvidia.com/deploy/xid-errors/latest/index.html) —— 编号、成因与建议动作的官方对应；看到编号先查它，再决定重启还是换卡。
- [nvidia-smi 文档](https://docs.nvidia.com/deploy/nvidia-smi/) —— `-d PERFORMANCE` 与 `-d ECC` 每段的字段定义，含 `Volatile` 在 Linux 上的清零条件；写解析脚本前读。
- [NVIDIA Hopper 架构白皮书](https://resources.nvidia.com/en-us-hopper-architecture/nvidia-h100-tensor-c) —— 700 W 配置与各格式峰值的原始口径；核对某个数字是不是带稀疏加成时读。
