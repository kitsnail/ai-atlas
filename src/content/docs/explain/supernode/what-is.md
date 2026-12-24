---
title: 第 1 站 scale-up 域是什么
description: 超节点把跨机那一跳换成柜内背板：72 卡一个域，仍是 18 个操作系统实例，出域带宽只有域内的十八分之一。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
超节点只买一件事：把跨机一跳换成柜内背板。72 卡同属一个交换域，但仍是 18 个操作系统实例，出域带宽跌至域内的 1/18。
:::

<figure class="atlas-figure">
  <img src="/diagrams/supernode/rack-backplane.svg" alt="GB200 NVL72 柜内背板与出域带宽对比图" />
  <figcaption>图 1　单柜 18 托盘 72 卡域内背板与 18:1 出域带宽边界。</figcaption>
</figure>

## 72 块卡同属一个背板域，但仍是 18 个操作系统实例

GB200 NVL72 由 18 个计算托盘（tray）组成，每托盘 2 块 Grace CPU 与 4 块 Blackwell GPU（NVIDIA MNNVL 用户指南），共 72 卡同属一个 NVLink 域。

按 NVIDIA IMEX 服务文档（Definitions 一节），域是「能经 NVLink 互通的一组节点」，节点是「至少带一块 GPU 的操作系统实例」。两项叠加，72 卡仍是 18 个独立系统。

托盘内 NVLink-C2C 只把同托盘双超级芯片并成一个逻辑单元交给本地系统，出不了托盘。

## 域内与出域存在 18:1 带宽断崖，边界由背板物理画定

域内外带宽按链路数心算（GB200/GB300 两代规格页 2024、2025 数字未变；网卡据 DGX SuperPOD GB200 参考架构）：

```text
域内单卡单向 = 18 条 NVLink × 50 GB/s = 900 GB/s（双向 1.8 TB/s）
整域双向总和 = 72 卡 × 1.8 TB/s       = 129.6 TB/s（标称 130 TB/s）
托盘出域带宽 = 4 张网卡 × 400 Gb/s    = 1.6 Tbps = 200 GB/s
单卡出域带宽 = 200 GB/s ÷ 4 卡        = 50 GB/s
域内 / 出域  = 900 ÷ 50               = 18 : 1（18 条 NVLink 换 1 条网卡）
```

域规模由背板连接器与交换机端口物理画定，改配置扩不出来；加卡必加托盘并动硬件。

## 集合通信出不出柜看三数对齐，链路上线只证卡在域里

判定通信是否出柜看三个数：参与卡数 `N`、本域卡数 `D`（NVL72 为 `72`），以及节点是否同在节点内存交换服务（Internode Memory Exchange，IMEX）域的 `nodes_config.cfg` 中。

`N ≤ D` 且同 IMEX 域才能留在柜内；否则至少一跳走网卡。IMEX 域靠静态配置声明，扩容漏配最常导致意外出柜。

先用只读命令核查卡是否注册进交换域（多卡用 `-i <卡号>` 逐卡查）：

```bash
nvidia-smi nvlink --status
nvidia-smi -i 0 -q | grep -A 4 "Fabric"
```

第一条应打出每卡 18 行、各 `50 GB/s`，缺行或 `<inactive>` 说明掉出交换层。第二条 `State`、`Status` 应为 `Completed`、`Success`；两者正常只证卡在域里，不出柜仍看 `N ≤ D`。

## 不同互联层级对应不同的物理边界与运维代价

换厂商边界随架构变：CloudMatrix384 用 16 柜（12 计算柜 + 4 通信柜）建 384 块 NPU 域（arXiv 2506.12708，2025-06-15），「一柜一域」只对当前代 NVIDIA 整柜成立：

| 方案 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **托盘内 NVLink-C2C** | 并双超级芯片给单个 OS | 限单托盘 4 卡 | 托盘内通信异常或掉卡 |
| **柜内 NVLink 背板** | 72 卡单向 900 GB/s 直连 | 换卡动背板、固件须全一致 | `<inactive>`、压测报固件错 |
| **IMEX 域声明** | 划定可直连节点集合 | 静态声明、扩容易漏 | 通信耗时升但域外网卡正常 |
| **跨柜 400G 网卡** | 承载出域与跨柜扩展 | 单卡 50 GB/s，18:1 断崖 | 跨机带宽打满、交换机拥塞 |

:::caution[四个最容易踩的 scale-up 域误判]
- **把 72 卡域当一台机器** → 共享的是链路，不是系统、显存或故障域，底层仍是 18 个 OS。
- **把 130 TB/s 当单卡或单向带宽** → 它是 72 卡双向和（`72 × 1.8 = 129.6`），非单卡也非单向。
- **把「同域」当「同并行组」** → 域只是上限，实际切分由并行策略定，见[第 3 站](/explain/supernode/domain-topology/)。
- **把「一柜一域」套到全厂商** → 如 CloudMatrix384 跨 16 柜建 384 卡域。
:::

**一句话复述。** 域是不经主机网络互访的一组卡，把跨机一跳换成背板，代价是 72 卡仍是 18 个系统、扩域动硬件。

**自检：N = 64 且每卡 `nvidia-smi nvlink --status` 均为 18 条 50 GB/s，能否确定通信未出柜？**

<details>
<summary>核对思路</summary>

不能。`N = 64 ≤ 72` 且链路正常只证卡在线，还须确认节点全部声明在同一 IMEX 域的 `nodes_config.cfg` 中，否则仍走网卡。

</details>

下一站：[第 2 站 铜与光的长度税](/explain/supernode/copper-vs-optics/)——看柜内背板为何只能用铜。

**延伸阅读。**

- [NVIDIA MNNVL 用户指南](https://docs.nvidia.com/multi-node-nvlink-systems/mnnvl-user-guide/overview.html) —— 72 卡单柜、无源背板、18 条 50 GB/s 链路原文。
- [NVIDIA IMEX 服务文档](https://docs.nvidia.com/multi-node-nvlink-systems/imex-guide/overview.html) —— 域、节点、IMEX 域定义与 `nodes_config.cfg`。
- [NVIDIA GB200 NVL72 规格页](https://www.nvidia.com/en-us/data-center/gb200-nvl72/) —— 130 TB/s 与单卡 1.8 TB/s 口径基准。
