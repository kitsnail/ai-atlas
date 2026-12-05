---
title: IOMMU 与 VFIO：设备直通为什么需要边界
description: 设备自己发起 DMA，CPU 的页表管不住它；IOMMU 划出可访问的内存，IOMMU 组是隔离的最小单位，vfio 交出的是整组。
stage: seedling
---

一个设备能读写哪些内存，CPU 的页表管不住。设备做直接内存访问（Direct Memory Access，DMA）时用自己的地址发请求，绕开 CPU 的地址翻译；把它整个交给用户态程序之前，必须先给它划一条边界。这条边界由 I/O 内存管理单元（Input/Output Memory Management Unit，IOMMU）划，划出来的最小单位是 IOMMU 组，vfio 交出去的正是整组。边界、单位、交出，三步。

先说边界。驱动在发命令前用 `dma_map_*` 把一段内存映射给设备，设备只被允许访问映射过的区域；打开 DMA 翻译后，碰没映射的区域会直接失败。x86 上对应 Intel VT-d（`intel_iommu=on` 打开驱动）和 AMD-Vi。两个内核参数不是一回事：默认 DMA 走翻译，`iommu=pt`（等价于 `iommu.passthrough=1`）才让 DMA 绕过 IOMMU。

边界不是按设备给的，是按组给的。IOMMU 组是一组能与系统其他设备隔离开的设备，也是保证用户态安全访问的最小粒度，所以 vfio 把组当作所有权单位。组怎么划由 PCIe 拓扑决定：中间隔着一个不支持访问控制服务（Access Control Services，ACS）的桥，桥后面的设备会被并进同一组，因为桥允许流量改道、绕开 IOMMU。

这就解释了"只直通一个 VF"为什么常常失败：VF 和切出它的 PF（物理功能）同组时，PF 还绑在宿主驱动上，而这个组不能被内核驱动和 vfio 同时持有。要让组可用，组内每个设备都得从宿主驱动解绑、再绑到 vfio 驱动；绑不上 vfio 的设备，至少要解绑宿主驱动——这样组能交给 vfio，但那块设备自己用不了。整组交出意味着 PF 也一起交出去，宿主失去这张卡的管理能力。

绑到 vfio-pci，设备就从宿主驱动手里被拿走，出现 `/dev/vfio/$GROUP`，中断和 DMA 由用户态驱动自己管；绑到内核网络驱动，它仍然是一块普通网口，宿主照常收发。没有 IOMMU 也不是绝对不能用 vfio：存在 NOIOMMU 模式，用 `enable_unsafe_noiommu_mode` 打开，顾名思义没有物理隔离，还需要 `CAP_SYS_RAWIO`，在没有原生 IOMMU 组的设备上绑定会污染内核。

查组只需要两条只读命令——第一条输出形如 `../../../../kernel/iommu_groups/26`，末段数字就是组号；第二条按组列出成员，同一个目录里的设备即同组：

```bash
readlink /sys/bus/pci/devices/<BDF>/iommu_group
ls /sys/kernel/iommu_groups/*/devices
```

| 绑定 | 宿主看到什么 | 谁管中断与 DMA | 适合 |
| --- | --- | --- | --- |
| netdev | 一块网口（或已被移进 Pod） | 内核驱动 | socket |
| vfio-pci | `/dev/vfio/$GROUP`，设备已从宿主驱动解绑 | 用户态驱动 | DPDK、虚拟机直通 |

一句话复述：IOMMU 划边界，组是边界的最小单位，vfio 交出整组。代价是整组交出会连 PF 一起失去，非 ACS 的桥还会把更多设备挤进同一组。SR-IOV 侧的 PF、VF 与 numvfs 见[SR-IOV 是什么](/explain/infra/sriov-concepts/)；来源：内核 `Documentation/driver-api/vfio.rst`、x86 IOMMU 文档、kernel-parameters.txt、sysfs-kernel-iommu_groups、sriov-network-device-plugin v3.11.0，核对日期为 2026-12-05。
