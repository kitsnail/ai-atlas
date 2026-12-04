---
title: SR-IOV 是什么：PF、VF 与 IOMMU
description: SR-IOV 把一块网卡拆成一个管理用的 PF 和若干可分配的 VF；VF 可交给内核网络栈或 vfio，后者直接访问设备，需要 IOMMU 限定其内存范围。
stage: seedling
---

一块物理网卡在内核里是一个 PCI 设备。SR-IOV 在硬件层面把它拆成两类功能：Physical Function（PF）与 Virtual Function（VF）。PF 是完整的物理功能，管理整块网卡；VF 由 PF 派生，使用与普通 PCI 设备相同的驱动，系统把它当作独立网卡处理，可以整体分给某个使用者。

VF 的数量由 PF 决定，上限来自 PF 的 SR-IOV 扩展能力结构中的 TotalVFs 字段。sysfs（`/sys` 下的内核接口文件）中的 `sriov_totalvfs` 给出该值，写入 `sriov_numvfs` 的数量须不超过它。PF 仍控制 VF 的属性：mac 是 VF 的硬件地址，vlan 是分配给 VF 的 VLAN，trust 决定是否信任 VF 用户（可能影响安全与性能），max_tx_rate 是最大发送带宽（Mbps）。这些属性通过 `ip link` 的 `dev` 参数指向所属 PF 设置。

同一个 VF 有两种用法，区别在于持有它的驱动。在 Linux 内核网络驱动（netdev）下，VF 是宿主机上的普通网络接口，sriov-cni 可以把每个 VF 作为独立接口分给容器，使用者经网络接口访问，无需设备文件。在 vfio 下，VF 由 vfio-pci 持有，vfio 框架把设备直接暴露给应用程序或虚拟机，使用者直接操作设备本身，设备文件与前者不同。

I/O 设备可以自行发起 DMA（设备直接访问内存）。内核文档指出，许多现代系统提供 DMA 隔离设施，保证 I/O 设备的行为被限制在其边界之内，这套设施就是 IOMMU。x86 上包括 AMD-Vi 与 Intel VT-d。由此推出：走 vfio 路径必须有 IOMMU 限定设备能访问的内存范围，否则没有边界。

IOMMU 的隔离单位是组（group），而不是单个设备。vfio 文档把组定义为能与系统中其他设备隔离的一组设备；组内有多个设备时，每一个都须绑定到 vfio 驱动，组上的操作才被允许。因此一个 VF 能否单独交给应用程序，取决于它所在的组。

三者串起来：PF 决定能拆出几个 VF；每个 VF 按持有它的驱动确定用法；选择 vfio，就要有 IOMMU 把设备限定在组内。步骤与 Kubernetes 中的配置见 [SR-IOV 在 Kubernetes 上的操作页](/operate/infra/sriov-on-kubernetes/)。

来源（2026-12-05 核对）：Linux 内核 PCI IOV、vfio、sysfs ABI 文档，iproute2 ip-link 手册，k8snetworkplumbingwg 的 sriov-network-device-plugin 与 sriov-cni README。未取证、本文未写：SR-IOV 出现的动机与性能数字；BIOS 中 VT-d、AMD-Vi 的开启位置；IOMMU 在平台上的开启方式；VF 重启后的持久化；迁移、可观测与隔离安全的官方论述。
