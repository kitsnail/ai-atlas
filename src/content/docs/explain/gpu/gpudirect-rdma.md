---
title: 专题：GPUDirect RDMA 为什么要绕开主机内存
description: GPUDirect RDMA 让网卡直接读写 GPU 显存；路径上每一段都要成立，任一段缺席，数据就悄悄退回主机内存中转。
stage: budding
sidebar:
  order: 7
---

:::note[核心结论]
GPUDirect RDMA 让网卡经 BAR 窗口直接读写 GPU 显存，省掉上绕主机内存那一趟；代价是路径上五段条件必须同时成立，缺一段往往静默退回老路。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/gpudirect-rdma.svg" alt="老路经 PCIe Switch 上绕 CPU Root Complex 与主机内存中转，GPUDirect RDMA 在同交换机下由网卡与 GPU BAR 窗口点对点直通" />
  <figcaption>图 1　省掉的是上绕 Root Complex 与主机内存那一段落脚。</figcaption>
</figure>

## 网卡经 BAR 窗口直读显存，省掉上绕主机内存那一脚

老路上网卡只会对系统地址空间做直接内存访问（Direct Memory Access，DMA），认不出显存，跨机数据必须在主机内存落一脚，白占主机内存与 PCIe（Peripheral Component Interconnect Express）带宽并拉长等待：

```text
老路：GPU 显存 → PCIe Switch → CPU Root Complex → 主机内存 → 网卡（多一趟拷贝与等待）
直通：GPU 显存（BAR 窗口） ↔ PCIe Switch ↔ 网卡（双向 DMA，地址映射由 NVIDIA 内核驱动代为完成）
```

GPUDirect RDMA 把远程直接内存访问（Remote Direct Memory Access，RDMA）扩到 GPU 显存：显存经基址寄存器（Base Address Register，BAR）窗口暴露给 PCIe 设备，再通过内核 DMA-BUF（推荐）或旧 nvidia-peermem 模块登记给 RDMA 设备。

## 路径上五段条件缺一不可，多数失败会静默退回老路

NVIDIA 集合通信库（NCCL）把网卡与 GPU 距离分为 `PIX`（同交换机）、`PXB`（多交换机）、`PHB`（同主机桥）、`NODE`（同 NUMA 跨多主机桥）、`SYS`（跨 NUMA）五级，距离机制见[第 4 站 互联](/explain/gpu/interconnect/)。五段条件各自把守一关：

| 机制 / 条件 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **距离门限与同 Root Complex** | 默认 `NCCL_NET_GDR_LEVEL=PXB` 且同上游 PCIe Root Complex | 拓扑受限，网卡与 GPU 必须成对近距布局 | 落入 `PHB`/`NODE`/`SYS` 时静默退回主机内存，训练只变慢不报错 |
| **PCIe Switch ACS 关闭** | 允许同交换机下点对点（P2P）直通 | 开启 IOMMU 时固件或内核默认打开 ACS 重定向 | `ReqRedir+`/`UpstreamFwd+` 强行上送 Root Complex，显著降速甚至挂死 |
| **显存登记（DMA-BUF / nvidia-peermem）** | 把显存 BAR 窗口注册给 RDMA 网卡 | 依赖内核版本或额外内核模块维护 | 模块未加载或内核不支持，直通无法启用并回退老路 |
| **发送直读（`NCCL_NET_GDR_READ`）** | 控制发送侧网卡是否直接读显存 | 部分 PCIe 平台上直读不一定比读主机内存快 | 强开后发送带宽反降或尾延迟升高 |

多数条件不满足时 NCCL 不会抛错，只是悄悄切回主机内存中转；而输入输出内存管理单元（IOMMU）触发的访问控制服务（ACS）拦截症状像框架 bug，排障必须主动核对硬件控制位。

## 上线前先查 PCIe Switch 的 ACS 控制位

确认 PCIe Switch 是否打开了上游重定向，在节点上跑一条只读命令：

```bash
lspci -vvv | grep -E "^[0-9a-f]{2}:|ACSCtl:"
```

命令保留设备头并只过滤 `ACSCtl:` 控制状态行；若看到 `ReqRedir+` 或 `UpstreamFwd+`（带 `+` 号），说明上游重定向处于开启状态，会阻断同交换机 P2P 直通，需按厂商指引关闭。

:::caution[三个最容易踩的 GPUDirect RDMA 误判]
- **NCCL 没报错就等于走上了 GDR 直通** → 距离跨过主机桥落到 `PHB`/`NODE`/`SYS` 时，NCCL 默认静默退回主机内存，吞吐悄悄打折。
- **把 ACS 拦截引起的降速挂死当成框架 bug** → 开启 IOMMU 会连带打开下游 PCIe Switch 的 `ReqRedir`/`UpstreamFwd`，拦截 P2P 却不报 NCCL 错。
- **任何平台都无脑打开 `NCCL_NET_GDR_READ`** → 部分 PCIe 平台上网卡直读显存反而不如读主机内存快，需要按平台实测决定。
:::

**一句话复述。** 网卡经 BAR 窗口直读显存省掉上绕 Root Complex 与主机内存那一脚，前提是距离不超 `PXB`、同根复合体、ACS 未拦截、显存登记就位，缺一段就悄悄退回老路。

**自检：节点上 `lspci -vvv` 显示 PCIe Switch 带有 `ReqRedir+`，且训练未报 NCCL 错却持续降速，真正发生了什么？**

<details>
<summary>核对思路</summary>

PCIe Switch 的 ACS 上游重定向开启，拦截了网卡与 GPU 间的同交换机 P2P 流量并强行上送 CPU Root Complex，导致通信降速甚至挂死，需按厂商指引关闭 ACS 重定向。

</details>

下一站：[专题：NUMA 亲和为什么影响喂卡速度](/explain/gpu/numa-alignment/)——跨机直通查清后，看单机内 CPU、内存与 GPU 如何落在同一个 NUMA 节点。

**延伸阅读。**

- [NVIDIA GPUDirect RDMA 开发文档](https://docs.nvidia.com/cuda/gpudirect-rdma/index.html) —— BAR 窗口、同上游 Root Complex 限制与 DMA-BUF / nvidia-peermem 机制说明。
- [NCCL 环境变量文档（NCCL_NET_GDR_LEVEL）](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html) —— 五级距离门限与 `NCCL_NET_GDR_READ` 开关定义。
