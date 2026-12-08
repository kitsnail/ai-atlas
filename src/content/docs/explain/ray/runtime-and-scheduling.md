---
title: 第 2 站 运行时与调度：先筛后选，资源是令牌
description: Ray 先筛出声明资源够用的节点，再由策略选一个；资源是记账用的逻辑数字，autoscaler 因此只能按声明的缺口扩容。
stage: seedling
sidebar:
  order: 2
---

**你在哪。** 上一站的远程调用已经发出去了，这一站问的是：谁决定这个任务在哪台机器上跑。答案是调度器，而它手里能用的只有每台机器声明的资源数字。

<figure class="atlas-figure">
  <img src="/diagrams/ray/runtime-scheduling.svg" alt="Ray 任务调度图：主流程从左到右为 driver 提交任务、筛选可行节点、策略选一个节点、节点上的 worker 执行；下方左侧的资源卡列出 CPU、GPU、自定义资源，标明它是逻辑令牌、只做准入、不做 CPU 隔离；右侧 autoscaler 卡只读声明的逻辑需求，按缺口增减节点；右下红色卡片标出单个任务超过任一节点容量时扩不出来。" />
  <figcaption>图 1　图看的是「谁决定任务落在哪台机器」。主流程自左向右读；资源卡说明调度比较的是什么，autoscaler 卡说明扩容依据什么。</figcaption>
</figure>

**三件必须记住的事。** 一是进程角色：head 节点跑集群管理进程，包括 autoscaler（自动扩缩容组件）、全局控制存储（Global Control Store，GCS，记录集群状态的存储）和 driver（启动程序、提交任务的进程）；worker 节点只跑用户代码并存放对象。GCS 默认把状态放在内存里，它挂掉时整个集群失败。二是资源是逻辑令牌：节点启动时声明自己有多少 CPU 和 GPU，调度器只拿这些数字做准入，声明不限制物理使用，它只做准入，不做 CPU 隔离。三是调度分两步：先按资源声明和标签选择器（label selector，按节点标签筛选）筛出可行节点，再由策略从中选一个。

这两步在 Kubernetes 上还有一层。要看某个 Ray Pod 能否被 Kubernetes 放到节点上，敲：

```bash
kubectl describe pod <pod名> -n <命名空间>
```

这条命令看的是 K8s 层的调度，不是 Ray 的逻辑调度，两者不能互相替代。Pod 处于 Pending（等待中）时，末尾 Events 段里若有 FailedScheduling（调度失败）事件，消息会写明哪类资源不够，形如 `Insufficient cpu`（示例，以实际输出为准）。判读时，若原因是资源不足，就把 Pod 的 requests 和节点可分配量对一遍；若 Events 为空，问题就不在资源，要去看别的层。

**代价与征兆。** 资源是声明，不是测量。调度器不知道任务实际占了多少 CPU，autoscaler 也一样：它只响应任务和 actor（Ray 中的有状态工作单元）提交的逻辑资源请求，忽略应用指标和物理利用率。于是 1 CPU 的 worker 上跑着一个很忙的任务，只要声明没有缺口，autoscaler 就不会因为 CPU 高而加机器。另一种常见的扩不出来，是单个任务的需求超过任一节点的总量：无论扩多少个同型号节点，都没有一个能容纳它。节点本身也不是 Ray 凭空造出来的，Kubernetes 上还需要另配 Kubernetes cluster autoscaler 去供给节点。两套 autoscaler 的空闲默认值也不同：虚拟机（Virtual Machine，VM）版空闲 5 分钟才缩容，KubeRay 版的空闲默认是 60 秒，两者语境不同，不能互换。

**容易走错的地方。** 一是以为 num_cpus 会限制实际 CPU。它只是记账：声明 1 个 CPU 的任务并不会被关在一个核上，照样能把机器跑满，而其他任务只能看到剩下的声明数。二是以为扩了 Pod 就等于扩了节点。Pod 要调度到节点上，节点不够就得由 Kubernetes 那一层供给；只加 Pod 副本，声明的资源缺口可能依旧存在。三是以为 actor 的占用是一个固定值。actor 创建调度时占 1 个 CPU，运行时占 0 个，所以文档建议为 actor 显式写 num_cpus，而不是依赖默认值。

**一句话检验：** 给你一个 1 CPU 的 worker，上面跑着一个占满 CPU 的任务，队列里又来一个要 1 CPU 的任务，你能不能不看 top，只凭声明的资源判断它会排队还是落位，并说清理由。

**一句话复述：** 调度器先筛出声明资源够用的节点，再用策略选一个；资源是记账的令牌，autoscaler 只按令牌缺口扩容，CPU 实际忙不忙它看不见。

**延伸阅读。**

- [Ray 调度概览](https://docs.ray.io/en/latest/ray-core/scheduling/index.html) —— 两步筛选与 DEFAULT、SPREAD 两种策略的定义；要挑策略时先读它。
- [Ray 资源模型](https://docs.ray.io/en/latest/ray-core/scheduling/resources.html) —— 逻辑资源、分数资源与 CUDA_VISIBLE_DEVICES 的边界；写 num_gpus 小数前读它。
- [Ray 集群关键概念](https://docs.ray.io/en/latest/cluster/key-concepts.html) —— head 与 worker 的分工，以及 autoscaler 只看逻辑需求的说明。

来源说明：进程角色、资源记账、两步调度与 autoscaler 行为均有官方文档原文依据（✓）；kubectl 输出的形态是按 Kubernetes 常见格式写的，未在本页证据中逐字核对（△），以实际输出为准。两套 autoscaler 的空闲默认值分别来自 Ray 官方 configuring-autoscaling（VM 版 5 分钟）与 KubeRay 的 configuring-autoscaling（60 秒）两页（✓）。
