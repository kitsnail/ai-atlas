---
title: 专题：GPU Operator 管了哪几层组件
description: GPU Operator 替你把驱动、工具包、设备插件等组件以 Pod 铺到每台 GPU 节点；驱动一碰宿主机，责任就回到你这边。
stage: budding
sidebar:
  order: 9
---

:::note[核心结论]
NVIDIA GPU Operator 按依赖顺序以 Pod 铺齐六类 GPU 组件，但**装和配是两件事**：驱动一贴宿主机，OS/内核兼容或预装维护的责任就回到你这边。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/operator-orchestration.svg" alt="NFD 先打 pci-10de.present 标签，随后宿主机内核态驱动与用户态 Container Toolkit 就绪，最后启动设备插件、GFD、DCGM 与 MIG Manager" />
  <figcaption>图 1　谁等谁：内核态驱动与用户态运行时先过关，上层组件才启动。</figcaption>
</figure>

## 六类组件按依赖依次就绪，驱动不过关后面全阻塞

NVIDIA GPU Operator 是按依赖自动调谐的控制器，默认在每台 GPU 工作节点部署六类组件：内核态驱动（默认容器化 open 内核模块驱动）、用户态 NVIDIA Container Toolkit、设备插件（device plugin）、GFD（GPU Feature Discovery）、DCGM 监控与 MIG Manager。依赖顺序不可颠倒：

```text
NFD 扫描 PCI（打 pci-10de.present=true）
  → 宿主机内核态驱动加载 → 用户态 Container Toolkit（写 containerd 配置与 CDI 规范）
    → 设备插件上报 kubelet + GFD / DCGM / MIG Manager 启动
```

各层组件的分工、代价与阻塞信号如下：

| 组件层 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **NFD（前置依赖）** | 扫描 PCI 总线并打 `pci-10de.present=true` 识别目标节点 | 集群已有独立 NFD 时必须关闭内置项 | 缺少 PCI 标签，Operator 不向该节点下发组件 |
| **内核态驱动** | 加载 GPU 内核模块，供上层枚举硬件 | 强绑定宿主机 OS 与内核，需 `privileged` 等特权 | 驱动 Pod 不 Running，后续工具包与设备插件全阻塞 |
| **Container Toolkit** | 写入 containerd 配置与 CDI 规范并重启运行时 | 需 `privileged`、`hostPID`、`hostIPC` 改写宿主机配置 | 运行时未就绪，容器无法挂载 GPU 设备 |
| **设备插件与上层组件** | 上报 GPU 给 kubelet，提供 GFD 标签、DCGM 监控与 MIG 管理 | 强依赖驱动与运行时先过关 | 节点无 `nvidia.com/gpu.present=true` 或容量未上报 |

不归 Operator 装的有两样：宿主机的操作系统与内核，以及集群里已单独维护的 NFD。

## 责任在驱动一线断开，特权要求收紧命名空间边界

内核态驱动贴着宿主机，约束全落在运维侧。用 ClusterPolicy 托管驱动时，节点须保持兼容的 OS 与内核版本，并关闭自动内核更新。

若宿主机已预装驱动，该段责任交回人工维护：安装时设 `driver.enabled=false`，或给节点打控制标签 `nvidia.com/gpu.deploy.driver=false` 跳过驱动 Pod，让 Operator 直接拉起工具包与上层组件。由于驱动容器与工具包需要 `privileged`、`hostPID`、`hostIPC`，Operator 命名空间只应由管理员访问。

## 装好未生效时，从组件 Pod 倒查到节点标签

组件装完却用不上 GPU，沿依赖链倒着查 Pod 状态与节点标签：

```bash
kubectl get pods -n gpu-operator -o wide
kubectl describe node <节点名>
```

第一条确认驱动与工具包 Pod 是否为 `Running`（分界点在驱动：驱动不就绪，后面全起不来）。第二条在 `Labels` 与 `Events` 核对 `feature.node.kubernetes.io/pci-10de.present=true`、`nvidia.com/gpu.deploy.driver=false`（预装驱动场景）及状态标签 `nvidia.com/gpu.present=true`。

:::caution[三个最容易踩的 GPU Operator 误判]
- **装上 Operator 就不用管宿主机 OS 与内核** → 托管驱动强依赖兼容内核，未关自动内核更新会在升级后直接弄断驱动。
- **集群已有 NFD 还保留 Operator 内置 NFD** → NFD 是前置依赖，已有独立 NFD 时必须关掉内置项，避免冲突。
- **把 Operator 命名空间当普通业务命名空间开放权限** → 驱动与工具包持有 `privileged`、`hostPID`、`hostIPC` 特权，命名空间只该限管理员访问。
:::

**一句话复述。** Operator 按依赖铺齐内核态驱动、用户态运行时与上层组件；驱动贴着宿主机，装在哪、配没配对，最后要看运维那一半。

**自检：宿主机已预装好 GPU 驱动，部署 GPU Operator 时不想让它重复拉起驱动 Pod，该怎么配，并核对哪个节点标签？**

<details>
<summary>核对思路</summary>

安装时设 `driver.enabled=false`，或给对应节点打控制标签 `nvidia.com/gpu.deploy.driver=false` 跳过驱动 Pod；随后用 `kubectl describe node` 核对控制标签生效且节点出现 `nvidia.com/gpu.present=true`。

</details>

下一站：[附录 三条路线与术语速查](/explain/gpu/appendix/)——六站与三个落地专题齐了，按现场症状直接走诊断路线或速查术语。

**延伸阅读。**

- [NVIDIA GPU Operator 架构与组件文档](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/overview.html) —— 六类组件职责、依赖顺序与特权说明。
- [NVIDIA GPU Operator 快速上手与预装驱动文档](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/getting-started.html) —— `driver.enabled=false`、节点控制标签与关闭内置 NFD 配置。
