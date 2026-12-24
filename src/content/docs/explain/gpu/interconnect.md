---
title: 第 4 站 互联
description: PCIe 5.0 x16 单向约 63 GB/s，NVLink 4 单向 450 GB/s；张量并行一旦跨出 NVSwitch 域，链路就差七倍。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
单卡装不下就要向外借：切单层走张量并行，分层给多机走流水线并行。同口径下 **NVLink 4 单向 450 GB/s** 是 **PCIe 5.0 x16（63 GB/s）的七倍**，但这七倍只在机箱内 NVSwitch 域成立，出机箱走网卡会再掉九倍。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/interconnect-paths.svg" alt="四卡互联拓扑与 all-reduce 路径：双 CPU Socket PCIe 树中，GPU0 与 GPU1 同挂 CPU0 的 PCIe Switch A（PIX，约 63 GB/s）并由 NVSwitch 互联（NV18，单向约 450 GB/s）；GPU2 挂 CPU0 的 Switch B（与 GPU0 为 PHB）；GPU3 挂 CPU1（跨 Socket 为 SYS）；下方对比域内与跨 PCIe/SYS 的 all-reduce 同步等待。" />
  <figcaption>图 1　先沿 GPU0 找路径层级，再比较下方 all-reduce 时间线：通信越慢，同步越会挤掉计算时间。</figcaption>
</figure>

## 同口径下 NVLink 比 PCIe 快七倍，但只在机箱域内成立

PCIe 是通用总线，按代际和 lane 数算带宽；NVLink 是专用链路，按条数算带宽。核对三档链路必须统一成单向口径：

```text
PCIe 5.0 x16 单向 = 32 GT/s × 16 × (128/130) ÷ 8 ≈ 63 GB/s（双向 126 GB/s）
H100 NVLink 4 双向 = 18 条 × 50 GB/s = 900 GB/s → 单向 450 GB/s（约 PCIe 7 倍）
跨机 400 Gb/s NDR 网卡单向 = 50 GB/s（仅为 NVLink 单向的 1/9）
```

NVSwitch 将机箱内所有 NVLink 收进交换芯片再分发，让 HGX 8 卡底座内任意两卡满速直连。一旦跨出机箱，链路就换成 InfiniBand 或 RoCE 网卡，带宽瞬间回落一个量级。

## 用 nvidia-smi topo -m 核对路径，张量并行组不能见 SYS

模型切分有没有落在快链路上，直接用只读命令查拓扑矩阵：

```bash
nvidia-smi topo -m
```

命令打印 GPU、CPU 与网卡的交叉方阵，末尾自带 legend 说明各字母含义。

判读聚焦两卡交叉格：`NV18`（`NV#`）代表同在 NVSwitch 域内且有 18 条链路；`PIX` / `PXB` 过 PCIe 交换机；`PHB` 同 CPU 过主机桥；`SYS` 跨 CPU 插槽。张量并行组交叉处必须全为 `NV#`，只要出现 `SYS`，通信就开始吞噬算力。

## 跨出快链路或关掉 P2P，集合通信就会反客为主

互联路径选错或环境配置不当，卡会花大量时间等同步，而平均利用率看着仍不低：

| 路径/机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **NVSwitch 域内（NV18）** | 机箱 8 卡任意对满速 450 GB/s 单向 | 受限于单机箱物理边界 | 跨出单机扩展张量并行时吞吐骤降 |
| **同机 PCIe（PIX/PXB/PHB）** | 通用总线直连，单向约 63 GB/s | 比 NVLink 慢七倍，易成同步瓶颈 | 集合通信耗时超过计算、卡空等 |
| **关 P2P / 跨插槽（SYS）** | 虚拟化或 IOMMU 隔离设备访问 | 无法直达，绕主机内存搬两趟（掉至 ~31 GB/s） | 实测带宽腰斩、拓扑不对称拖出慢节点 |
| **跨机网卡（IB / RoCE）** | 连接多机集群，承接流水线或数据并行 | 400 Gb/s NDR 单向仅 50 GB/s | 张量并行跨机后同步时间吃光算力 |

:::caution[四个最容易踩的互联误判]
- **拿 NVLink 带宽估多机集群** → 出机箱走 InfiniBand 或 RoCE 网卡（NDR 单向 50 GB/s），不是 NVLink。
- **把 900 GB/s 当单向做容量规划** → 900 GB/s 是双向总带宽，单向只有 450 GB/s，账会算高一倍。
- **假定 P2P 一定可用** → 虚拟化或 IOMMU 下常关 P2P，数据绕主机内存搬两趟，63 GB/s 直接跌到 31 GB/s 量级。
- **认为卡多就一定更快** → 张量并行每层都要同步部分和，跨出 NVSwitch 域多加的卡只会多加等待。
:::

**一句话复述。** PCIe 按 lane 卖带宽，NVLink 按条卖，NVSwitch 把条收成一个机箱域；张量并行切法绝不能跨出这个域。

**自检：同一台机器上两卡做一次全归约（all-reduce，把两卡部分和加齐），实测带宽落在 450 GB/s 那一档，还是 63 GB/s 那一档？**

<details>
<summary>核对思路</summary>

先用 `nvidia-smi topo -m` 看两卡交叉格：若是 `NV18`（同在 NVSwitch 域内），上限落在 450 GB/s 单向档；若是 `PIX`/`PXB`/`PHB`，落在 63 GB/s 档；若 P2P 被关或为 `SYS`，还会再腰斩到 31 GB/s 量级。

</details>

下一站：[第 5 站 切分](/explain/gpu/partitioning/)——切不出去的单卡，怎么同时分给几个租户而不互踩。

**延伸阅读。**

- [NVIDIA NVLink 与 NVSwitch](https://www.nvidia.com/en-us/data-center/nvlink/) —— 各代链路条数与带宽口径；核对 18 条、900 GB/s 是否为双向时读。
- [NCCL 用户指南](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/) —— ring 与 tree 怎么按拓扑选路径；通信成为瓶颈后再读。
- [nvidia-smi 文档](https://docs.nvidia.com/deploy/nvidia-smi/) —— `topo` 与 `-d` 的字段定义；矩阵字母看不懂就回来查。
