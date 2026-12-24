---
title: 专题：GPU Operator 管了哪几层组件
description: GPU Operator 替你把驱动、工具包、设备插件等组件以 Pod 铺到每台 GPU 节点；驱动一碰宿主机，责任就回到你这边。
stage: seedling
sidebar:
  order: 9
---

训练节点要跑起来，先得凑齐一整套 GPU 软件组件。NVIDIA GPU Operator（一个按依赖顺序自动调谐的控制器）做的，是把这套组件以 Pod 的形式铺到每台 GPU 节点上。本页只走一条线：谁装、按什么先后、责任在哪里断开。装（install）和配（configure）是两件事，后文每一段都在回答其中一个。

**清单归它装。** 默认安装会在每台 GPU 工作节点上部署六类组件：内核态驱动（默认以容器形式安装 open 内核模块驱动）、用户态 NVIDIA Container Toolkit（负责写入 containerd 配置与 CDI 规范）、设备插件（device plugin，把设备报给 kubelet）、GFD（GPU Feature Discovery，给节点打 GPU 特征标签）、DCGM 监控与 MIG Manager。不归它装的有两样：宿主机的操作系统与内核，以及已有集群中单独维护的节点特征发现（NFD）——NFD 是它的前置依赖，默认由它部署，若集群里已有 NFD 则必须关掉内置项。

**顺序是依赖卡出来的。** NFD 最先启动，扫描 PCI 总线并给含 NVIDIA 设备的节点打上 `feature.node.kubernetes.io/pci-10de.present=true` 标签，Operator 借此识别目标节点。随后宿主机内核态驱动与用户态 Container Toolkit 依次就绪；只有内核模块加载完成、容器运行时配置生效，设备插件才能枚举 GPU 并上报给 kubelet，GFD、DCGM 与 MIG Manager 才会跟着启动。驱动没过关，后面整列组件都会阻塞等待。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/operator-orchestration.svg" alt="NFD 先打 pci-10de.present 标签，随后宿主机内核态驱动与用户态 Container Toolkit 就绪，最后启动设备插件、GFD、DCGM 与 MIG Manager" />
  <figcaption>图 1　谁等谁：内核态驱动与用户态运行时先过关，上层组件才启动。</figcaption>
</figure>

**责任在驱动这一线断开。** 内核态驱动贴着宿主机，因此约束全落在你这边：用 ClusterPolicy 托管驱动时，GPU 节点需保持兼容的 OS 与内核版本，并关掉自动内核更新。若宿主机已预装驱动，这段责任整段交回人工维护：可在安装时设 `driver.enabled=false`，或给节点打控制标签 `nvidia.com/gpu.deploy.driver=false` 跳过驱动 Pod，Operator 转而直接拉起工具包与上层组件。

**代价是特权。** 驱动容器与工具包需要 `privileged`、`hostPID`、`hostIPC`，才能加载内核模块、修改主机 containerd 配置并重启运行时，因此 Operator 命名空间只该由管理员访问。

**装好了但没生效，按这条线倒着查。** 先看各组件 Pod 状态，再核对节点标签。分界点在驱动：驱动 Pod 不 Running，工具包与设备插件都起不来；若宿主机已预装驱动，确认控制标签已生效且节点上出现了状态标签 `nvidia.com/gpu.present=true`。

```bash
kubectl get pods -n gpu-operator -o wide
kubectl describe node <节点名>
```

第一条看驱动与工具包 Pod 是否 Running；第二条在 Labels 与 Events 里核对 `feature.node.kubernetes.io/pci-10de.present=true`、`nvidia.com/gpu.deploy.driver=false`（预装驱动场景）以及 `nvidia.com/gpu.present=true`。

**一句话复述。** Operator 替你按依赖铺好内核态驱动、用户态运行时与上层组件；驱动贴着宿主机，装在哪、配没配对，最后要看你那一半。

**延伸阅读。** [NVIDIA GPU Operator 架构与组件文档](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/overview.html)；[NVIDIA GPU Operator 快速上手与预装驱动文档](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/getting-started.html)。
