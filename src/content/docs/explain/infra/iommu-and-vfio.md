---
title: IOMMU 与 VFIO：设备直通为什么需要边界
description: 设备自己发起 DMA，CPU 的页表管不住它；IOMMU 划出可访问的内存，IOMMU 组是隔离的最小单位，vfio 交出的是整组。
stage: seedling
sidebar:
  order: 5
---

一个设备能读写哪些内存，CPU 的页表管不住。设备做直接内存访问（Direct Memory Access，DMA）时用自己的地址发请求，绕开 CPU 的地址翻译；把它整个交给用户态程序之前，必须先给它划一条边界。这条边界由 I/O 内存管理单元（Input/Output Memory Management Unit，IOMMU）划，划出来的最小单位是 IOMMU 组，vfio 交出去的正是整组。边界、单位、交出，三步。

先说边界。驱动在发命令前用 `dma_map_*` 把一段内存映射给设备，设备只被允许访问映射过的区域；打开 DMA 翻译后，碰没映射的区域会直接失败。x86 上对应 Intel VT-d（`intel_iommu=on` 打开驱动）和 AMD-Vi。两个内核参数不是一回事：默认 DMA 走翻译，`iommu=pt`（等价于 `iommu.passthrough=1`）才让 DMA 绕过 IOMMU。

边界不是按设备给的，是按组给的。IOMMU 组是一组能与系统其他设备隔离开的设备，也是保证用户态安全访问的最小粒度，所以 vfio 把组当作所有权单位。组怎么划由 PCIe 拓扑决定：中间隔着一个不支持访问控制服务（Access Control Services，ACS）的桥，桥后面的设备会被并进同一组，因为桥允许流量改道、绕开 IOMMU。

这就解释了"只直通一个 VF"成败的关键：在支持并开启 PCIe ACS 隔离的常规服务器上，每个 SR-IOV VF 拥有独立的 IOMMU 组，可单独绑给 `vfio-pci` 而不影响 PF。只有在主板或桥不支持 ACS、导致 PF 与 VF 落入同一 IOMMU 组时，才会被连带受限——因为同一组不能被宿主驱动和 vfio 同时持有，整组交出时 PF 也必须解绑，宿主才会失去管理能力。

VFIO 内部按三层组织：`container` 承载地址空间与 IOMMU 页表，`group` 是最小硬件隔离单位，`device` 则是用户态打开的具体设备文件描述符。绑到 `vfio-pci` 后，设备从宿主驱动解绑并出现 `/dev/vfio/$GROUP`，中断和 DMA 改由用户态驱动接管；绑到内核网络驱动则仍是普通网口。没有 IOMMU 时也存在 NOIOMMU 模式（`enable_unsafe_noiommu_mode`），但没有物理隔离，需 `CAP_SYS_RAWIO` 且会污染内核。

查组只需要两条只读命令——第一条输出形如 `../../../../kernel/iommu_groups/26`，末段数字就是组号；第二条按组列出成员，同一个目录里的设备即同组：

```bash
readlink /sys/bus/pci/devices/<BDF>/iommu_group
ls /sys/kernel/iommu_groups/*/devices
```

| 绑定 | 宿主看到什么 | 谁管中断与 DMA | 适合 |
| --- | --- | --- | --- |
| netdev | 一块网口（或已被移进 Pod） | 内核驱动 | socket |
| vfio-pci | `/dev/vfio/$GROUP`，设备已从宿主驱动解绑 | 用户态驱动 | DPDK、虚拟机直通 |

**一句话复述。** IOMMU 划边界，组是最小隔离单位，VFIO 按 container、group、device 三层把整组交给用户态；开启 ACS 时每个 VF 独立成组，无 ACS 时才会连带受限于 PF。SR-IOV 侧的 PF、VF 与 numvfs 见[SR-IOV 是什么](/explain/infra/sriov-concepts/)。

**延伸阅读。**

- [Linux Kernel VFIO Documentation](https://docs.kernel.org/driver-api/vfio.html)：内核官方文档，说明 VFIO 的 container/group/device 模型与 IOMMU 隔离约束。
- [Linux Kernel IOMMU Groups ABI](https://docs.kernel.org/ABI/testing/sysfs-kernel-iommu_groups)：内核 sysfs ABI 文档，说明 `/sys/kernel/iommu_groups` 目录结构与设备分组查看方式。
