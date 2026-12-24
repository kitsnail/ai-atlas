---
title: 专题：GPUDirect RDMA 为什么要绕开主机内存
description: GPUDirect RDMA 让网卡直接读写 GPU 显存；路径上每一段都要成立，任一段缺席，数据就悄悄退回主机内存中转。
stage: seedling
sidebar:
  order: 7
---

**主线：GPU 的数据最好别在主机内存里落一脚；绕开它的代价是路径上的每一段都要支持。**

老路上，要发给另一台机器的数据先躺在 GPU 显存里，而网卡只会对系统地址空间做直接内存访问（Direct Memory Access，DMA），它认不出显存。于是数据先经 PCIe Switch 上送 CPU Root Complex 拷进主机内存，网卡再从主机内存取走。多出来的这一趟占用主机内存与 PCIe（Peripheral Component Interconnect Express）带宽，还要等拷贝完成，通信才能继续。训练的通信本来就是 GPU 在等，多一趟就多等一段。

GPUDirect RDMA 是 NVIDIA 把远程直接内存访问（Remote Direct Memory Access，RDMA）扩展到 GPU 显存的做法，核心是让网卡把显存当作一段普通地址。GPU 显存通过基址寄存器（Base Address Register，BAR）窗口暴露给 PCIe 上的其他设备，网卡对它做双向 DMA 与对主机内存没有区别，地址翻译与映射由 NVIDIA 的内核驱动代为完成。显存登记给 RDMA 设备的办法有两种：内核的 DMA-BUF，或旧的 nvidia-peermem 模块，NVIDIA 在支持时推荐前者。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/gpudirect-rdma.svg" alt="老路经 PCIe Switch 上绕 CPU Root Complex 与主机内存中转，GPUDirect RDMA 在同交换机下由网卡与 GPU BAR 窗口点对点直通" />
  <figcaption>图 1　省掉的是上绕 Root Complex 与主机内存那一段落脚。</figcaption>
</figure>

绕开这一趟，需要路径上几段同时成立。其一，网卡与 GPU 要足够近：NVIDIA 集合通信库（NCCL）把距离由近到远分成 `PIX`（同交换机）、`PXB`（多交换机）、`PHB`（同主机桥）、`NODE`（同 NUMA 内跨多主机桥）、`SYS`（跨 NUMA）五级。`NCCL_NET_GDR_LEVEL` 默认门槛是 `PXB`，一旦跨过主机桥落到 `PHB`/`NODE`/`SYS`，默认就不走直达、退回主机内存。其二，两者要在同一个上游 PCIe Root Complex 下，这是 NVIDIA 文档写明的主要限制。其三，中间不能被绕道：开启输入输出内存管理单元（IOMMU）时，固件或内核会打开下游 PCIe Switch 的访问控制服务（ACS）重定向控制位；真正拦截点对点流量并强行上送 CPU Root Complex 的，正是 PCIe Switch 上的 ACS（`ReqRedir` / `UpstreamFwd`）。其四，显存登记办法（DMA-BUF 或 nvidia-peermem）要在节点就位。其五，发送时网卡直读显存受 `NCCL_NET_GDR_READ` 控制，在部分 PCIe 平台上直读不一定比读内存快。距离与路径层级的机制见[第 4 站 互联](/explain/gpu/interconnect/)。

不满足时，多数情况是静默降级而非报错。距离超出门限，NCCL 就退回先落主机内存的老路，训练照常跑，只是变慢。ACS 拦截引起的点对点问题更隐蔽：可能显著降速甚至挂死，症状像框架 bug 而不是 NCCL 报错，所以排障必须主动核对。

检查 PCIe Switch 是否打开了 ACS 上游重定向，用一条只读命令：

```bash
lspci -vvv | grep -E "^[0-9a-f]{2}:|ACSCtl:"
```

保留设备头并只看 `ACSCtl:` 控制状态行；若出现 `ReqRedir+` 或 `UpstreamFwd+`（带 `+`），说明开启了上游重定向，会阻断同交换机 P2P 直通，需按厂商指引关闭。

**一句话复述。** 网卡直读显存省掉的是上绕 Root Complex 与主机内存落脚，前提是距离不超 `PXB` 门限、同根复合体、ACS 未拦截、显存登记就位，缺一段就悄悄退回老路。

**延伸阅读。** [NVIDIA GPUDirect RDMA 开发文档](https://docs.nvidia.com/cuda/gpudirect-rdma/index.html)；[NCCL 环境变量文档（NCCL_NET_GDR_LEVEL）](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html)。
