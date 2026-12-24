---
title: 第 5 站 交付与运维
description: 交付单位是一个柜，故障单位是一个托盘，控制面单位是一个域；三个单位对不齐，运维的麻烦都从这里来。
stage: seedling
sidebar:
  order: 5
---

**你在哪。** 前四站把域讲成了一个整体：72 张卡、一层交换、一根铜背板、一柜水电。这一站把它交出去，然后弄坏它。主线是一句话——交付按柜、故障按托盘、控制面按域，三个单位对不齐，运维的所有麻烦都来自这个错位。

**三件必须记住的事。** 一是柜是交付与上电的单位。当前一代一个整柜由 18 个计算托盘（tray）和 9 个交换托盘一次成型，落在开放计算项目（Open Compute Project，OCP）的开放机架 v3（Open Rack v3，ORv3）里，外加管理交换机与电源架（NVIDIA MNNVL 用户指南与 IMEX 服务文档，2025）。但参考设计同时给了三种摆法：一柜 72 卡、两柜各 36 卡、一柜 36 卡（IMEX 服务文档，2025）。两柜那种靠[第 2 站](/explain/supernode/copper-vs-optics/)说的可插拔面板接口连出去。所以「一柜一域」是当前一代最紧的一种摆法，不是定义——柜和域是可以错开的两个单位。

二是故障域被抬到了柜这一级，但不是整柜。一张卡坏了，先停的是它所在的托盘：4 张卡、1 个操作系统实例（一柜 72 卡摊在 18 个托盘上），同柜另外 17 个托盘照跑。按柜算的是恢复动作——当前一代的整柜冷重启有固定序列：所有计算节点关机、所有交换托盘重启、所有电源架断交流电、等三分钟让电容放电、上电等两分钟基板管理控制器（Baseboard Management Controller，BMC）起来、再等两分钟网络操作系统 NVOS 起来、逐个验证交换托盘、最后用 BMC 逐托盘上电（MNNVL 用户指南，2025）。坏的是交换托盘或域控制面时，停的才是整个域。

三是控制面比单机多了三层。域控制器（NMX-Controller，NMX-C）只跑在一个交换托盘上，FM（Fabric Manager）与子网管理器跟着它跑，多跑一个不受支持；节点间内存交换服务（Internode Memory Exchange，IMEX）每个计算节点一个，成员清单写在 `nodes_config.cfg`，各节点的地址映射对不上就直接起不来；再外面是逐托盘的 BMC 带外管理与管理交换机（Top of Rack，TOR）。三层任一层不齐，卡是好的，域也不是好的。

故障不是异常，是常态。Llama 3 405B 预训练 54 天里发生 466 次中断，47 次计划内，419 次非计划；非计划中断里约 78% 归到硬件，GPU 一项占 58.7%；只有 3 次需要人工介入（The Llama 3 Herd of Models，2024-07-31）。这组数字的含义不是「硬件很糟」，而是：故障按台数累加，能自动化的是发现、隔离与重跑，不能自动化的是柜级序列与换件。

**代价与征兆。** 固件版本要整域一致：混版本扩容当天不报错，压测时才报，而且报在通信上，看起来像网络问题。IMEX 的内存映射走 TCP 与 gRPC，跑在管理网或数据网上——管理网抖一下，NVLink 完好而点对点访问退化。换一个托盘要重跑域级验证，不是换完就完。整柜断电的窗口按分钟计，业务侧要按「整个域一起没了」做容量规划，不是按单机。公开材料只给整柜断电窗口；单托盘换件与域重建时长取决于现场备件与验收流程，公开资料不提供统一 SLA。

怎么分辨「卡坏了」和「域没配好」：

```bash
nvidia-smi -i 0 -q | grep -A 4 "Fabric"
```

看 `Fabric` 段的 State 与 Status（多卡托盘可用 `-i <卡号>` 逐卡核查）：全为 Completed 与 Success，说明驱动与 FM 已握手，域是通的；出现别的值，先查域控制面，别先换卡。再核链路：每卡 18 条 NVLink、各 50 GB/s，合计 900 GB/s（第 1 站算过）；数对不上，查铜背板或交换托盘。

**容易走错的地方。** 按单机思路排障——先看 FM 与 IMEX，再看卡。扩容加机不改 `nodes_config.cfg`——IMEX 域仍是旧规模，新节点在域外。把 IMEX 域当 NVLink 域——前者是配置声明的成员集合，后者是背板画出的物理范围，两者可不一致。以为整柜交付就不管单托盘——交付单位大，维护单位仍小。

**一句话检验：一张卡坏了，谁停、停多久、怎么证明修好了？** **一句话复述：** 柜负责交付，托盘负责坏，域负责配；先对齐这三个单位，再谈排障。来源：NVIDIA MNNVL 用户指南（Overview、Rack Reboot Sequence、Verifying、Troubleshooting 四节）、NVIDIA IMEX 服务文档（Definitions 与 Deployment Models）、DGX GB200 SuperPOD 参考架构、The Llama 3 Herd of Models 第 3.3.4 节，核对日期 2026-04-12。

**延伸阅读。**

- [MNNVL 用户指南](https://docs.nvidia.com/multi-node-nvlink-systems/mnnvl-user-guide/overview.html) —— 整柜构成、冷重启序列与逐托盘验证；接手一个柜之前读。
- [IMEX 部署模型](https://docs.nvidia.com/multi-node-nvlink-systems/imex-guide/deployment.html) —— 域范围、分区范围、逐作业三种部署，决定故障隔离粒度；配 `nodes_config.cfg` 时读。
- [Llama 3 Herd of Models](https://arxiv.org/abs/2407.21783) —— 466 次中断的分类口径；要向别人证明「故障是常态」时读。
