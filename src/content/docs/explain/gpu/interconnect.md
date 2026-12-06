---
title: 第 4 站 互联
description: PCIe 5.0 x16 单向约 63 GB/s，NVLink 4 单向 450 GB/s；张量并行一旦跨出 NVSwitch 域，链路就差七倍。
stage: seedling
sidebar:
  order: 4
---

**你在哪。** 前三站都在一张卡内部算账：SM 发指令，Tensor Core 出算力，HBM 供数。这一站开始向外借。一层放不进一张卡，就把这层切开分给几张卡（张量并行）；整个模型装不下，就把层分给几台机器（流水线并行）。借来的算力、带宽、容量都不免费，价钱写在链路上：同一块硅，走哪条线、跨几道桥，差的是一个量级。

图 1 看的是同一台机器里，两张卡之间可能隔着几层。

```text
  示例：4 卡托盘，路径从短到长
    GPU0 ===== NV18 ===== GPU1    same NVLink fabric    450 GB/s
    GPU0 ---- PIX  ------ GPU2    same PCIe switch       63 GB/s
    GPU0 ---- SYS  ------ GPU3    cross CPU socket       via UPI
```

**三件必须记住的事。** 一是 PCIe 是通用总线，带宽由代际和 lane 数乘出来：5.0 代每条 lane 32 GT/s，编码开销 128/130，16 条 lane 换算成字节是 32 乘 16 乘 128 再除 130 再除 8，约 63 GB/s，这是单向；双向 126 GB/s，也就是显卡插槽能给一张卡的全部。二是 NVLink 是专用链路，不留给别的设备：一条 50 GB/s，H100 每卡 18 条，18 乘 50 得 900 GB/s——这个数是双向口径，折成单向 450 GB/s。450 除以 63 约等于 7，所以「PCIe 与 NVLink 差一个量级」不是修辞，是同一口径下的七倍。三是这个七倍只在机箱内成立：NVSwitch 把一台机器里的全部链路收进交换芯片再分发，任意两张卡之间都是满速，于是互联域以机箱为界，HGX 的 8 卡底座就是域的大小；出机箱走 InfiniBand 或 RoCE，不是 NVLink，带宽改按网卡算——一张 400 Gb/s 的 NDR 网卡折成单向只有 50 GB/s，和 NVLink 的 450 又差九倍。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/interconnect-paths.svg" alt="四卡互联拓扑与 all-reduce 路径：GPU0 到 GPU1 经过 NVSwitch/NVLink，单向约 450 GB/s；到 GPU2 走 PCIe PIX、约 63 GB/s；到 GPU3 可经过 PXB 或跨 CPU socket 的 SYS，通信段更长、SM 等待更多。" />
  <figcaption>图 1　先沿 GPU0 找路径层级，再比较下方 all-reduce 时间线：通信越慢，同步越会挤掉计算时间。</figcaption>
</figure>

切法落没落在快链路上，看一眼就知道：

```bash
nvidia-smi topo -m
```

它打印一张方阵：行与列都是 GPU 编号，最后几行是 CPU 和网卡。两卡交叉处的单元格，就是它们之间的最短路径标记；命令末尾自带一段 legend，逐字母解释标记含义。判读只有一条：`NV18` 里的数字是这条路径上的 NVLink 条数，说明两卡在同一个交换域内；`PIX` 或 `PXB` 要过 PCIe 交换机；`PHB` 是同一颗 CPU 下、过主机桥；`SYS` 表示跨了 CPU 插槽。要组成张量并行组的卡，交叉处必须全是 `NV#` 一类的标记——出现 `SYS`，说明这一步已经跨出快链路，通信时间开始吃掉算力。

**代价与征兆。** 跨 PCIe 做集合通信，通信时间会超过计算时间，卡在等，不在算，平均利用率看着还行。拓扑不对称时出现慢节点：一步同步要等最慢的那对卡，整批跟着降速。对等访问（Peer-to-Peer，P2P）被关掉时更隐蔽——虚拟化或输入输出内存管理单元（Input-Output Memory Management Unit，IOMMU）下常见——数据不能卡对卡直达，要绕回主机内存搬两趟，有效带宽直接减半，从 63 GB/s 掉到 31 GB/s 量级。

**容易走错的地方。** 拿 NVLink 带宽去估多机集群，多机是网卡，不是 NVLink。把 900 GB/s 当单向数字做容量规划，账会高出一倍。假定 P2P 一定可用，于是按直连算时间，实测却慢一半。以及最常见的：认为卡多就快——张量并行的每一层都要把部分和加齐，这一步落不进计算里，出不了 NVSwitch 域，多加的卡只多加等待。

**一句话检验：同一台机器上两卡做一次全归约（all-reduce，把两卡的部分和加齐），实测带宽落在 450 GB/s 那一档，还是 63 GB/s 那一档？** 一句话复述：PCIe 按 lane 卖带宽，NVLink 按条卖，NVSwitch 把条收成一个域，切法不能跨出这个域。下一站：切不出去的卡，还得同时分给几个租户。

**延伸阅读。**

- [NVIDIA NVLink 与 NVSwitch](https://www.nvidia.com/en-us/data-center/nvlink/) —— 各代的链路条数与带宽口径；想核对 18 条、900 GB/s 是不是双向时读。
- [NCCL 用户指南](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/) —— ring 与 tree 怎么按拓扑选路径；通信成为瓶颈后再读。
- [nvidia-smi 文档](https://docs.nvidia.com/deploy/nvidia-smi/) —— `topo` 与 `-d` 的字段定义；矩阵里的字母看不懂就回来查。
