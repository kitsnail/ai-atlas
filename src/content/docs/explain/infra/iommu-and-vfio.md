---
title: IOMMU 与 VFIO：设备直通为什么需要边界
description: 设备自己发起 DMA，CPU 的页表管不住它；IOMMU 划出可访问的内存，IOMMU 组是隔离的最小单位，vfio 交出的是整组。
stage: budding
sidebar:
  order: 5
---

:::note[核心结论]
设备直接内存访问（DMA）绕开 CPU 页表，直通前必须划边界。**IOMMU 划边界，IOMMU 组是最小隔离单位，VFIO 交出整组**；开启 ACS 时 VF 才可独立直通。
:::

## IOMMU 给设备 DMA 划内存边界，默认翻译与 pt 模式语义相反

设备做直接内存访问（Direct Memory Access，DMA）时用总线地址直接读写内存，CPU 页表管不住它。交出设备前须由 I/O 内存管理单元（Input/Output Memory Management Unit，IOMMU）划边界：

```text
1. 划边界：驱动调用 dma_map_* 映射内存 → IOMMU 翻译并拦截越界 DMA
2. 定单位：PCIe 拓扑（含 ACS）决定隔离粒度 → 划出 IOMMU 组
3. 交出去：解绑宿主驱动并绑 vfio-pci → 整组移交用户态
```

x86 上对应 Intel VT-d（`intel_iommu=on` 打开驱动）与 AMD-Vi。默认 DMA 走翻译，碰未映射区域直接失败；仅配了 `iommu=pt`（等价 `iommu.passthrough=1`）才绕过 IOMMU。

## IOMMU 组才是隔离最小单位，ACS 决定 VF 能否独立直通

IOMMU 边界按 **IOMMU 组**划分，同组设备无法互相隔离，VFIO 因此以整组为所有权单位。

分组由 PCIe 拓扑决定：若经过不支持访问控制服务（Access Control Services，ACS）的桥，桥允许流量改道绕开 IOMMU，桥后设备会被并入同一组。

这决定了「只直通单个 VF」的成败：开启 ACS 的常规服务器上每个 SR-IOV VF 独立成组，可单绑 `vfio-pci` 不影响 PF；无 ACS 导致 PF 与 VF 同组时，整组交出须连带解绑 PF，宿主失去管理能力。

## VFIO 按三层模型交出整组，不同绑定决定中断与 DMA 归属

VFIO 内部按三层组织：`container` 承载地址空间与 IOMMU 页表，`group` 是最小硬件隔离单位，`device` 是用户态打开的具体设备文件描述符。

设备绑定到 `vfio-pci` 后，会从宿主驱动解绑并暴露 `/dev/vfio/$GROUP`，中断和 DMA 改由用户态驱动接管；绑到内核网络驱动则仍是普通网口。无 IOMMU 时也存在 NOIOMMU 模式（`enable_unsafe_noiommu_mode`），需 `CAP_SYS_RAWIO` 且会污染内核。

| 绑定/模式 | 作用与宿主视角 | 代价与前提 | 线上失效信号 |
| --- | --- | --- | --- |
| **netdev（内核驱动）** | 呈普通网口（或移入 Pod），内核管中断与 DMA，适合 socket | 走内核协议栈，不适合用户态直通 | 误绑到 `vfio-pci` 后宿主网口消失 |
| **vfio-pci（直通）** | 暴露 `/dev/vfio/$GROUP`，用户态管中断与 DMA，适合 DPDK/虚拟机 | 依赖 IOMMU 与 ACS，须整组解绑 | 同组有设备被宿主占用时绑定失败 |
| **NOIOMMU 模式** | 无硬件 IOMMU 时强行经 VFIO 暴露设备 | 无物理隔离、需 `CAP_SYS_RAWIO`、污染内核 | 内核出现 taint 标记，DMA 越界无拦截 |

## 用 sysfs 两条只读命令核对设备所在组与同组成员

决定直通某个 VF 或网卡前，先查它的 IOMMU 组号和同组成员，确认没有与 PF 或其他宿主设备混在同一组：

```bash
readlink /sys/bus/pci/devices/<BDF>/iommu_group
ls /sys/kernel/iommu_groups/*/devices
```

第一条输出形如 `../../../../kernel/iommu_groups/26`，末段数字即组号；第二条列出每个组内的 BDF 成员，同一目录下的设备属于同组，只要同组里还混着 PF 或存储控制器，就不能单独把该 VF 交给 `vfio-pci`。

:::caution[三个最容易踩的直通误判]
- **以为 `iommu=pt` 是开启 IOMMU 翻译** → 恰恰相反，默认才走 DMA 翻译，`iommu=pt`（`iommu.passthrough=1`）是让 DMA 绕过 IOMMU 直通物理地址。
- **以为直通单个 VF 一定会连带搞挂 PF** → 开启 PCIe ACS 的常规服务器上每个 VF 独立成组，可单独绑 `vfio-pci`；只有无 ACS 导致同组时才会连带解绑 PF。
- **把 NOIOMMU 当成无 IOMMU 时的常规替代方案** → NOIOMMU 没有任何硬件 DMA 隔离，需要 `CAP_SYS_RAWIO` 且会污染内核，仅限极特殊受控环境。
:::

**一句话复述。** IOMMU 划边界，组是最小隔离单位，VFIO 按 `container`、`group`、`device` 三层把整组交给用户态；开启 ACS 时每个 VF 独立成组，无 ACS 时才会连带受限于 PF。

**自检：在宿主上运行 `ls /sys/kernel/iommu_groups/26/devices`，发现里面同时列出了某块网卡的 PF 和它的 2 个 VF，此时能只把其中一个 VF 绑给 `vfio-pci` 而不影响宿主管理口吗？为什么？**

<details>
<summary>核对思路</summary>

不能。VFIO 以整个 IOMMU 组为所有权单位，同一组不能被宿主内核驱动和 `vfio-pci` 同时持有；PF 与 VF 同组（通常因桥或主板未开启 ACS）意味着交出整组时 PF 也必须解绑，宿主会失去该网卡的管理能力。

</details>

下一站：[SR-IOV 是什么](/explain/infra/sriov-concepts/)——看网卡如何在 PCIe 上切出 PF 与 VF，以及 `sriov_numvfs` 如何控制数量。

**延伸阅读。**

- [Linux Kernel VFIO Documentation](https://docs.kernel.org/driver-api/vfio.html) —— 内核官方文档，说明 VFIO 的 container/group/device 模型与 IOMMU 隔离约束。
- [Linux Kernel IOMMU Groups ABI](https://docs.kernel.org/ABI/testing/sysfs-kernel-iommu_groups) —— 内核 sysfs ABI 文档，说明 `/sys/kernel/iommu_groups` 目录结构与设备分组查看方式。
