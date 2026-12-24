---
title: 专题：NUMA 亲和为什么影响喂卡速度
description: 三方的 NUMA 位置在 kubelet 放行 Pod 时才收拢裁决；错过这一刻，或资源请求写错，对齐就不成立。
stage: budding
sidebar:
  order: 8
---

:::note[核心结论]
CPU、内存与 GPU 落在同一个非统一内存访问（Non-Uniform Memory Access，NUMA）节点，由 kubelet Topology Manager 在 Pod 准入时收拢裁决一次；错过这一刻或资源请求写错，对齐即失效。
:::

<figure class="atlas-figure">
  <img src="/diagrams/gpu/numa-alignment.svg" alt="四个 NUMA 节点列中 CPU、内存、设备各自错位，由 CPU Manager、Memory Manager、Device Manager 提供 TopologyHint 给 Topology Manager 收拢裁决" />
  <figcaption>图 1　三方各挑各的，由各自 Manager 交出提示，收拢只发生一次。</figcaption>
</figure>

## 三方各挑各的，Topology Manager 只在准入时收拢一次

多 socket 机器上，每颗 CPU 挂本地内存，设备挂在某一侧 PCIe（Peripheral Component Interconnect Express）总线上。跨 NUMA 访存要过片间互连、多一截延迟，三方落三个节点则每次喂卡多跨一段（PCIe 带宽与路径见[第 4 站 互联](/explain/gpu/interconnect/)）。

原本 CPU Manager、Memory Manager 与 Device Manager 互不知情，各自挑选资源；收口发生在 kubelet 的 Pod 准入（admission）瞬间：

```text
CPU Manager     ─→ TopologyHint（位掩码，每位代表一个 NUMA 节点）┐
Memory Manager  ─→ TopologyHint（位掩码）                        ├→ Topology Manager 逐位比对 → 放行或拒绝
Device Manager  ─→ TopologyHint（位掩码）                        ┘
```

调度器不感知节点内拓扑，Pod 可能先落到节点，再在准入阶段因对齐失败被拒。一旦放行，资源已分配、容器已启动，kubelet 不会回头把它们挪到同节点，错位只能删掉 Pod 重来。

## 任一 Manager 缺提示或策略为 none，对齐就会局部失效

三方提示是否完整，取决于 Pod 的资源写法与节点组件配置：

| 组件 / 配置 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **CPU Manager** | 给独占 CPU 的 Guaranteed Pod 提供 NUMA 提示 | 要求整数个独占 CPU 且请求等于上限 | 共享 CPU、BestEffort 或策略为 `none` 时只给默认提示，CPU 不受对齐约束 |
| **Memory Manager** | 约束容器内存与目标 NUMA 节点对齐 | 需提前划分节点内存与预留口径 | 未提供有效提示时内存跨 socket 分配，喂卡延迟升高 |
| **Device Manager 与插件** | 设备插件注册时上报 GPU 所在 NUMA 拓扑 | 依赖设备插件正确实现拓扑上报 | 插件不报拓扑时 kubelet 看不见设备位置，对齐漏掉设备侧 |
| **Topology Manager 作用域** | 按 `container` 或 `pod` 粒度收拢三方提示 | `pod` 粒度更严格，对齐失败拒绝率更高 | 设为 `container` 时同 Pod 内多容器各算一次，落在不同 NUMA 节点 |

只要三方中任意一方拿不到有效提示，对齐就只覆盖其余部分，喂卡链路仍会跨节点。

## 先查节点 kubelet 配置，确认策略与作用域都已开启

核对节点当前放行策略，运行一条只读命令查看 kubelet 配置：

```bash
kubectl get --raw "/api/v1/nodes/<节点名>/proxy/configz"
```

输出为一大段 JSON，重点看两个字段：`topologyManagerPolicy` 为 `none` 说明对齐根本没开；`topologyManagerScope` 为 `container` 时每个容器各算一次，要把同 Pod 的多个容器压到同一 NUMA 节点，必须改为 `pod`。

:::caution[三个最容易踩的 NUMA 亲和误判]
- **以为调度器已经保证了节点内 NUMA 对齐** → 调度器不感知拓扑，真正裁决在节点 kubelet 准入时发生，对齐失败会直接在节点被拒。
- **把共享 CPU 或 BestEffort Pod 当成会被对齐的对象** → 只有整数个独占 CPU 的 Guaranteed Pod（且 CPU Manager 策略非 `none`）才能拿到独占 CPU 拓扑提示。
- **Pod 跑起来后再想办法把资源挪到同一 NUMA** → 准入放行后分配已固定，kubelet 不会事后迁移，只能删掉 Pod 重新准入。
:::

**一句话复述。** CPU、内存与设备各挑各的节点，Topology Manager 在准入那一刻收拢三方提示、裁决一次；资源请求写错或策略未开，对齐随之失效。

**自检：某节点 `topologyManagerPolicy` 已开启，但一个带 GPU 的 Pod 仍出现 CPU 与 GPU 跨 NUMA，且该 Pod 未写任何 CPU requests/limits，原因是什么？**

<details>
<summary>核对思路</summary>

未写 requests/limits 的 Pod 属于 BestEffort，而非申请整数个独占 CPU 的 Guaranteed Pod，CPU Manager 只会给出默认提示，因此 CPU 侧未被纳入对齐约束。

</details>

下一站：[专题：GPU Operator 管了哪几层组件](/explain/gpu/operator-orchestration/)——单机拓扑对齐后，看集群如何把驱动、运行时与设备插件按依赖铺到每台 GPU 节点。

**延伸阅读。**

- [Kubernetes Topology Manager 官方文档](https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/) —— 策略级别、`container`/`pod` 作用域与准入裁决机制。
- [Kubernetes CPU Management Policies 官方文档](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/) —— Guaranteed Pod 与整数个独占 CPU 提示的前提条件。
