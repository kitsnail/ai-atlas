---
title: SR-IOV 是什么：PF、VF 与 numVfs
description: SR-IOV 把一块网卡切成一个 PF 和若干 VF；VF 是独立 PCIe 设备，数量由 numvfs 决定，用法由绑定哪个驱动决定。
stage: seedling
---

一块网卡要给几个互不可见的隔离域用，最直接的办法是宿主机跑一个软件交换机，所有包先进宿主内核，再分发给各个使用者。每个包都要由宿主逐个转发。单根 I/O 虚拟化（Single Root I/O Virtualization，SR-IOV）把这件事交给网卡硬件去做：切出来的 VF 之间由硬件保证互不可见，不用宿主逐包转发来维持隔离。

网卡在硬件里被切成两类功能。物理功能（Physical Function，PF）是整卡，负责管理；虚拟功能（Virtual Function，VF）是切出来的功能，可以整个交给一个使用者。VF 一旦建出来，`lspci` 里就多一块 PCI Express（PCIe）设备，有自己的总线/设备/功能号（Bus/Device/Function，BDF）、配置空间和内存映射 I/O（Memory-Mapped I/O，MMIO）空间。开 VF 前它只占一行，开后多出几行；驱动也通常与 PF 不同，Intel E810 上 PF 用 `ice`，VF 用 `iavf`：

```bash
lspci -nn | grep -i ethernet
```

<figure class="atlas-figure">
  <img src="/diagrams/infra/sriov-pf-vf.svg" alt="同一张物理网卡在 PCIe 总线上并列呈现 PF 0000:18:00.0（驱动 ice）以及 VF0 0000:18:00.1、VF1 0000:18:00.2，各自具备独立 BDF、配置空间与 MMIO，按绑定驱动分别走向内核网口 iavf 或用户态 vfio-pci。" />
  <figcaption>图 1　PF 与 VF 在 PCIe 总线上并列呈现，用法由绑定驱动决定（BDF 为示例）。</figcaption>
</figure>

所谓"启用"，就是让 PF 按给定数量把 VF 建出来。前置条件有三条：内核编进了 `CONFIG_PCI_IOV`（SR-IOV 的编译选项）；PF 已绑定一个提供 `sriov_configure` 回调的驱动（内核靠它按数量建 VF，没有则写入直接报 ENOENT）；写入值不超过卡的上限。两个文件都在 PF 的 `device` 目录下：`sriov_totalvfs` 只读，`sriov_numvfs` 可读可写，读出来就是当前数量；写 `sriov_numvfs` 即启用或改数量，VF 出现或消失，不用重启机器。建出来的 VF 会在同一个目录下多出 `virtfn*` 链接，数量对不上时先看这里的链接是否齐全。改数量时内核要求当前值为 0，所以是两步：先写 0，再写目标值；不先归零返回 EBUSY，超过上限返回 `ERANGE`，写入与当前值相同则什么也不发生。

会真建 VF：只在实验机敲，占用中的别动。

```bash
cat /sys/class/net/<PF名>/device/sriov_totalvfs
echo 0 > /sys/class/net/<PF名>/device/sriov_numvfs
echo 2 > /sys/class/net/<PF名>/device/sriov_numvfs
ls -l /sys/class/net/<PF名>/device/virtfn*
```

后两行建出两个链接，VF 消失则一起消失。同一个 VF 有两种用法，区别在绑定（bind）到哪个驱动：绑到内核网络驱动就是一块普通网口，适合要 socket 的场景；绑到 `vfio-pci` 则交给用户态程序直接操作设备，适合 DPDK（Data Plane Development Kit，数据平面开发套件）或整机直通虚拟机。后者的边界、所有权和整组隔离见[IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/)；netdev 用法下 VF 会被 CNI 移进 Pod 的命名空间，见[CNI 与网络命名空间](/explain/infra/what-is-cni/)。

一句话复述：PF 切 VF，numvfs 定数量，驱动定用法。Kubernetes 上的步骤见 [SR-IOV 在 Kubernetes 上的部署与排障](/operate/infra/sriov-on-kubernetes/)；switchdev、OVS 卸载和 RDMA 不在本页范围。来源：[Linux 内核 PCI IOV 文档](https://docs.kernel.org/PCI/pci-iov-howto.html)、[sysfs ABI（sysfs-bus-pci）](https://www.kernel.org/doc/Documentation/ABI/testing/sysfs-bus-pci)、[sriov-cni](https://github.com/k8snetworkplumbingwg/sriov-cni)，核对日期为 2026-12-05。
