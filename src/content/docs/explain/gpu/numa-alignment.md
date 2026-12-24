---
title: 专题：NUMA 亲和为什么影响喂卡速度
description: 三方的 NUMA 位置在 kubelet 放行 Pod 时才收拢裁决；错过这一刻，或资源请求写错，对齐就不成立。
stage: seedling
sidebar:
  order: 8
---

**主线：CPU、内存与设备落在同一个非统一内存访问（Non-Uniform Memory Access，NUMA）节点，这件事在 kubelet 放行 Pod 的那一刻决定，放行之后没有第二次机会。**

多 socket 的机器上，每颗 CPU 挂着自己的一块内存，设备则挂在某一侧的 PCIe（Peripheral Component Interconnect Express）总线上。CPU 访问本地内存最快，访问另一个 NUMA 节点的内存，数据要过一次片间互连，延迟多一截。三方落在三个节点，每次喂卡都要多跨一段，这就是不对齐的代价。PCIe 的带宽与路径层级见[第 4 站 互联](/explain/gpu/interconnect/)，这里只关心三方各自落在哪一侧。

问题出在三方各挑各的。CPU Manager 挑 CPU，Memory Manager 挑内存，Device Manager 挑设备，三个决策原本互不知情。kubelet 里的 Topology Manager 是收口点：CPU Manager、Memory Manager 与 Device Manager 分别交出位掩码（每一位代表一个 NUMA 节点）形式的拓扑提示（TopologyHint）。Topology Manager 逐位比对三方提示，找出能满足全部提示的 NUMA 节点；找得到就按策略放行，找不到就拒绝，策略决定可偏离的程度。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/numa-alignment.svg" alt="四个 NUMA 节点列中 CPU、内存、设备各自错位，由 CPU Manager、Memory Manager、Device Manager 提供 TopologyHint 给 Topology Manager 收拢裁决" />
  <figcaption>图 1　三方各挑各的，由各自 Manager 交出提示，收拢只发生一次。</figcaption>
</figure>

这个裁决只发生在 Pod 准入（admission）的时候。调度器不感知拓扑，Pod 可能先被调度到某台机器，再在那台机器上因对齐失败被拒。准入一旦通过，资源已经分配、容器已经启动，对齐的结果就定了，kubelet 不会回头把它们挪到同一个节点。所以放行之后没有补救的路径，错过这一刻，只能删掉 Pod 重来。

提示的内容取决于 Pod 怎么申请。只有整数个独占 CPU 的 Guaranteed Pod（请求与上限相等的 Pod），CPU 侧才拿到与独占 CPU 相关的提示；共享 CPU 的 Pod，或 BestEffort（没写任何请求与上限的 Pod），CPU 侧只拿到默认提示，对齐管不到它。CPU Manager 策略为 `none` 时，即便是 Guaranteed Pod，CPU 侧也只有默认提示。设备侧依赖插件：设备插件在注册时要回报拓扑，否则 kubelet 看不见设备在哪一侧。三方里只要有一方拿不到提示，对齐就只覆盖了一部分资源。

放行的策略可以用只读命令看。节点的 kubelet 配置里有两个相关字段：

```bash
kubectl get --raw "/api/v1/nodes/<节点名>/proxy/configz"
```

输出是一大段 JSON，只看两个字段。`topologyManagerPolicy` 为 `none` 时，对齐根本没开；`topologyManagerScope` 为 `container` 时，每个容器各算一次，要把一个 Pod 的多个容器压到同一个节点，得改成 `pod`。

**一句话复述。** CPU、内存与设备各挑各的节点，Topology Manager 在放行那一刻收拢三方提示、裁决一次；资源请求写错，提示就不完整，对齐随之失效。

**延伸阅读。** [Kubernetes Topology Manager 官方文档](https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/)；[Kubernetes CPU Management Policies 官方文档](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/)。
