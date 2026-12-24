---
title: SR-IOV 是什么：PF、VF 与 numVfs
description: SR-IOV 把一块网卡切成一个 PF 和若干 VF；VF 是独立 PCIe 设备，数量由 numvfs 决定，用法由绑定哪个驱动决定。
stage: budding
sidebar:
  order: 13
---

:::note[核心结论]
单根 I/O 虚拟化（SR-IOV）在网卡硬件里把整卡切成管理用的 **PF** 与可直配的 **VF**，由硬件保证隔离而省掉宿主软件交换机逐包转发；**`sriov_numvfs` 定数量，绑定驱动定用法**。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/sriov-pf-vf.svg" alt="同一张物理网卡在 PCIe 总线上并列呈现 PF 0000:18:00.0（驱动 ice）以及 VF0 0000:18:00.1、VF1 0000:18:00.2，各自具备独立 BDF、配置空间与 MMIO，按绑定驱动分别走向内核网口 iavf 或用户态 vfio-pci。" />
  <figcaption>图 1　PF 与 VF 在 PCIe 总线上并列呈现，用法由绑定驱动决定（BDF 为示例）。</figcaption>
</figure>

## 硬件直接切出 PF 与 VF，省掉宿主机软件交换机逐包转发

一块网卡要给多个隔离域用，传统做法是在宿主机跑软件交换机，所有包先进宿主内核再逐个转发。单根 I/O 虚拟化（Single Root I/O Virtualization，SR-IOV）把隔离下沉到网卡硬件，切出的 VF 之间由硬件保证互不可见。

硬件把网卡分成两类功能：物理功能（Physical Function，PF）代表整卡并负责管理；虚拟功能（Virtual Function，VF）是切出来的独立功能，可直接交给单个使用者。

VF 建出后就是独立的 PCI Express（PCIe）设备，拥有各自的总线/设备/功能号（Bus/Device/Function，BDF）、配置空间与内存映射 I/O（Memory-Mapped I/O，MMIO）空间；驱动通常也与 PF 不同，例如 Intel E810 上 PF 用 `ice`，VF 用 `iavf`。

用只读命令核对 PCIe 设备列表：开 VF 前网卡只占一行，开后同一总线号下会多出若干 VF 条目：

```bash
lspci -nn | grep -i ethernet
```

## 写 sriov_numvfs 动态增删 VF，改数量必须先归零再赋新值

启用 SR-IOV 需要满足三条前置条件：内核编进 `CONFIG_PCI_IOV`、PF 已绑定提供 `sriov_configure` 回调的驱动（缺回调则写 sysfs 直接报 `ENOENT`）、目标数量不超过硬件上限 `sriov_totalvfs`。

PF 的 `device` 目录下，`sriov_totalvfs` 只读、`sriov_numvfs` 可读可写，修改即动态增删 VF 而无需重启机器；内核要求改非零数量前必须先归零：

```text
1. 查上限：读 sriov_totalvfs（超上限写入返回 ERANGE）
2. 先归零：向 sriov_numvfs 写 0（当前非零直接改新值返回 EBUSY；写同值无操作）
3. 设目标：向 sriov_numvfs 写目标数 → device 目录下生成对应数量 virtfn* 链接
```

以下命令会真实创建和销毁 VF，**只在实验机执行，业务占用中的网卡切勿操作**：

```bash
cat /sys/class/net/<PF名>/device/sriov_totalvfs
echo 0 > /sys/class/net/<PF名>/device/sriov_numvfs
echo 2 > /sys/class/net/<PF名>/device/sriov_numvfs
ls -l /sys/class/net/<PF名>/device/virtfn*
```

执行后 `virtfn*` 链接数应与写入值一致；VF 数量对不上时，优先检查该目录下的 `virtfn*` 链接是否齐全。

## 同一块 VF 绑不同驱动，分别走向内核网口或用户态直通

建出的 VF 本身不决定数据面形态，绑定（bind）到哪个驱动才决定它是普通网口还是用户态直通设备：

| 机制/绑定 | 作用与数据面路径 | 代价与前置条件 | 线上失效信号 |
| --- | --- | --- | --- |
| **宿主机软件交换机** | 宿主内核逐包转发，给多隔离域共享物理网卡 | 宿主机 CPU 开销大、转发延迟高 | 高吞吐下宿主软中断打满 |
| **VF 绑内核驱动（netdev）** | 呈普通网口，供 socket 使用，可由 CNI 移进 Pod 命名空间 | 仍走协议栈；需宿主机与 Pod 侧 CNI 配合 | 移入 Pod 后宿主 `ip link` 消失 |
| **VF 绑 `vfio-pci`** | 交给用户态程序直接操作设备，适合 DPDK 或虚拟机直通 | 依赖 IOMMU 与 ACS 隔离整组交出 | 同组含 PF 时绑定失败或宿主断网 |

:::caution[三个最容易踩的 SR-IOV 误判]
- **直接往非零的 `sriov_numvfs` 写新数量** → 内核拒绝并报 `EBUSY`；修改数量必须先写 `0` 销毁现有 VF，再写目标值。
- **以为 VF 复用 PF 驱动** → 多数网卡 PF 与 VF 驱动不同（如 E810 为 `ice` 与 `iavf`），且未提供 `sriov_configure` 回调的驱动写 `sriov_numvfs` 会直接报 `ENOENT`。
- **把建出 VF 当成就能直接跑 DPDK** → 建出后默认多绑到内核 netdev 驱动，须显式改绑 `vfio-pci` 才能交给用户态（详见[IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/)）。
:::

**一句话复述。** PF 切 VF，numvfs 定数量，驱动定用法（switchdev、OVS 卸载和 RDMA 不在本页范围）。

**自检：当前某张 Intel E810 网卡的 `sriov_numvfs` 为 `4`，想直接扩容成 `8`，直接执行 `echo 8 > sriov_numvfs` 会发生什么？正确做法是什么？**

<details>
<summary>核对思路</summary>

会直接失败并返回 `EBUSY`。内核要求改数量前当前值必须为 `0`，因此必须先确认上限 `sriov_totalvfs >= 8` 且无业务占用，再先写 `0` 清空现有 VF，随后写 `8` 重建并核对 `virtfn*` 链接数。

</details>

下一站：直通边界看[IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/)，netdev 移入 Pod 看[CNI 与网络命名空间](/explain/infra/what-is-cni/)，集群实操见[SR-IOV 在 Kubernetes 上的部署与排障](/operate/infra/sriov-on-kubernetes/)。

**延伸阅读。**

- [Linux Kernel PCI Express I/O Virtualization HOWTO](https://docs.kernel.org/PCI/pci-iov-howto.html) —— 内核官方文档，详述 `sriov_numvfs` 生命周期与 sysfs 语义。
- [sriov-cni](https://github.com/k8snetworkplumbingwg/sriov-cni) —— 将 SR-IOV VF 移入容器网络命名空间的 CNI 插件仓库。
