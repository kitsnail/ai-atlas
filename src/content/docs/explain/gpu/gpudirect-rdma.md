---
title: GPUDirect RDMA 为什么要绕开主机内存
description: GPUDirect RDMA 让网卡直接读写 GPU 显存；路径上每一段都要成立，任一段缺席，数据就悄悄退回主机内存中转。
stage: seedling
---

**主线：GPU 的数据最好别在主机内存里落一脚；绕开它的代价是路径上的每一段都要支持。**

老路上，要发给另一台机器的数据先躺在 GPU 显存里，而网卡只会对系统地址空间做直接内存访问（Direct Memory Access，DMA），它认不出显存。于是数据先从显存拷到主机内存，网卡再从主机内存取走。多出来的这一趟占用主机内存与 PCIe（Peripheral Component Interconnect Express）带宽，还要等拷贝完成，通信才能继续。训练的通信本来就是 GPU 在等，多一趟就多等一段。

GPUDirect RDMA 是 NVIDIA 把远程直接内存访问（Remote Direct Memory Access，RDMA）扩展到 GPU 显存的做法，核心是让网卡把显存当作一段普通地址。GPU 显存通过基址寄存器（Base Address Register，BAR）窗口暴露给 PCIe 上的其他设备，网卡对它做 DMA 与对主机内存没有区别，地址翻译与映射由 NVIDIA 的内核驱动代为完成。显存登记给 RDMA 设备的办法有两种：内核的 DMA-BUF，或旧的 nvidia-peermem 模块，NVIDIA 在支持时推荐前者。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/gpudirect-rdma.svg" alt="老路经主机内存中转，GPUDirect RDMA 让网卡直接读写显存" />
  <figcaption>图 1　省掉的正是主机内存那一段落脚。</figcaption>
</figure>

绕开这一趟，需要路径上好几段同时成立。其一，网卡与 GPU 要足够近：NVIDIA 集合通信库（NVIDIA Collective Communications Library，NCCL）把距离分成 PIX、PXB、PHB、SYS 几级（PIX 至 SYS 是两设备间的距离，由近到远是同交换机、多交换机、主机桥、跨处理器），`NCCL_NET_GDR_LEVEL` 规定允许的最远级别，超出就不走直达。其二，两者要在同一个上游 PCIe 根复合体下，这是 NVIDIA 文档写明的主要限制。其三，中间不能被绕道：输入输出内存管理单元（Input-Output Memory Management Unit，IOMMU）可能把点对点流量重定向到 CPU 根复合体，PCIe 交换机（PCIe switch）上打开的访问控制服务（Access Control Services，ACS）也要关掉。原因是点对点请求要过 IOMMU 的地址翻译与访问控制，ACS 便把它重定向到上游根复合体。其四，显存的登记办法要在节点上就位。其五，发送时网卡要能读显存；NCCL 为此单设 `NCCL_NET_GDR_READ`，因为在 PCIe 平台上，网卡直读显存可能比读内存略慢，省掉落脚不一定更快。距离与路径级别的机制见[第 4 站 互联](/explain/gpu/interconnect/)，这里不再重复。

不满足时，多数情况是静默降级，而不是报错。距离超出门限，NCCL 就不走直达，数据回到先落进主机内存的老路，训练照常跑，只是变慢。IOMMU 引起的点对点问题更隐蔽：可能显著降速，甚至挂死，症状常常像应用或框架的 bug，而不是一条清楚的 NCCL 错误。所以排障要主动检查，不能等报错。

检查 ACS 是否打开，用一条只读命令：

```bash
lspci -vvv | grep SrcValid
```

输出里出现 `SrcValid+`，说明这个 PCIe 桥上的 ACS 可能已经打开，需要核对是否该关掉。

**一句话复述。** 网卡直读显存省掉的是一次主机内存落脚，前提是距离、根复合体、IOMMU 与 ACS、登记办法、读方向这几段全部成立，缺一段就悄悄退回老路。

来源：chip-to-cluster 的对应页面与正文引用的官方文档。
