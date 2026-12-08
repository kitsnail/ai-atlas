---
title: 专题 调度与队列：Kueue 不是调度器
description: Kueue 决定 Ray 工作负载能不能开始，不选节点；batchScheduler 填的是 schedulerName，只能选 Pod 调度器，两者不在同一层。
stage: seedling
sidebar:
  order: 6
---

**你在哪。** 前五站讲的是 Ray 的编程模型、运行时与调度、对象与故障、四个库，以及 KubeRay 的落地；到了集群，问题变成多个 Ray 作业如何排队，以及整组 Pod 能否一起起来（gang scheduling，即整组同时调度）。这里有一个矛盾：KubeRay 的 `batchScheduler` 取值里没有 Kueue，但在本集群里，Kueue（Kubernetes 原生的配额与排队系统）的 webhook 却覆盖了 `ray.io` 的资源。下面先把层次拆开，再回到这个矛盾。

<figure class="atlas-figure">
  <img src="/diagrams/ray/scheduling-layers.svg" alt="四层调度示意：自上而下为 Kueue 准入、KubeRay operator、Pod 调度器、Ray 调度器，层间标注创建 CR、创建 Pod 与放置 task 的衔接动作。" />
  <figcaption>图 1　自上而下回答四个问题：能不能开始，起哪些 Pod，Pod 落哪，task 落哪。Kueue 只占第一层，不负责 Pod 落点。</figcaption>
</figure>

**四层，各管一件事。**

| 层 | 组件 | 决定什么 | 不决定什么 |
| --- | --- | --- | --- |
| 准入／队列 | Kueue | Workload 能否开始，排队、配额、优先级 | Pod 落在哪个节点 |
| 声明／翻译 | KubeRay operator | 把 RayCluster、RayJob 等 CR 转成 Pod，并按 batchScheduler 设置 schedulerName | 节点容量是否足够 |
| Pod 调度 | kube-scheduler，或 Volcano、YuniKorn、Kai、scheduler-plugins | Pod 落到哪个节点，gang 在这一层实现 | 作业是否被准入 |
| 任务放置 | Ray 调度器（DEFAULT／SPREAD） | task 与 actor 在已有节点上的位置 | Pod 何时启动 |

**为什么列表里没有 Kueue。** Kueue 管的是配额、排队与准入，决定作业何时被允许启动，而不是 Pod 怎么调度。官方原话是「Kueue does not replace any existing Kubernetes components」，kube-scheduler 与控制器仍各司其职。配额预留不等于 Pod 调度：Kueue 放行之后，Pod 仍要由某个调度器绑定到节点。`batchScheduler` 填的是 `schedulerName`，只能是 Pod 调度器，所以 Kueue 不在它的取值里。换一种说法：Kueue 回答的是「这一批作业现在该不该占用配额」，Pod 调度器回答的是「这一组 Pod 放到哪几个节点上才能同时跑起来」，两个问题的输入、输出与失败方式都不同。Kueue 放行后若 Pod 仍然 Pending，问题多半出在第三层的节点容量或 gang 条件上，而不是准入本身。

**四个取值各自做什么。**

| 取值 | 做什么 | 版本与限制 |
| --- | --- | --- |
| volcano | 写 schedulerName=volcano，建 PodGroup（一组 Pod 共享的调度分组，名为 `ray-<name>-pg`），minMember 为期望副本数加 1 | 需先装 Volcano；RayJob 1.6+；RayService 代码与文档冲突 `[待核实]`，代码只处理 RayCluster 与 RayJob |
| yunikorn | 靠 RayCluster 标签 `ray.io/gang-scheduling-enabled=true` 与队列标签，创建占位 Pod 做 gang | 1.2.2+，alpha；RayJob gang 需 1.6+；文档未写 Pod 的 schedulerName |
| kai-scheduler | PodGrouper 自动做 gang；RayCluster 必须带 `kai.scheduler/queue` 标签 | 1.6+；缺标签则 Pod 一直 Pending；RayJob K8sJobMode 不支持 |
| scheduler-plugins | Pod 带 `scheduling.x-k8s.io/pod-group` 标签，由 PodGroup 实现 gang | 仅 single scheduler mode，1.4.0+；文档只写 RayCluster |

**Kueue 管什么、不管什么。** Kueue 通过 `kueue.x-k8s.io/queue-name` 标签选队列，用 ClusterQueue（集群级队列，定义用量上限）与 LocalQueue（命名空间级队列）做配额与排队；对 RayJob 与 RayCluster 的接管方式是控制 spec.suspend。Workload 整体预留配额后才放行，这保证了 head 与 worker 不会被零散放行，但它不保证节点容量，那一层仍要靠 Pod 调度器。读文档时注意区分「整体准入」与「整组落点」两件事，前者是 Kueue 的职责，后者不是。

- 版本：RayJob、RayCluster 需 Kueue ≥0.6.0、KubeRay ≥1.1.0；RayService 需 Kueue ≥0.17.0、KubeRay ≥1.3.0。
- 限制：不能复用已有 RayCluster；单 Workload 最多 18 个 PodSet，即 worker 组最多 17 个；RayJob 需 `shutdownAfterJobFinishes=true`；RayCluster 存在期间一直占配额；Kueue 不选节点。

**本集群的实际状态。**

1. Kueue 为 v0.20.2，integrations 只有 batch/job、jobset、trainjob、mpijob，没有 ray.io。
2. webhook 中有 validate 与 mutate 的 raycluster、rayjob、rayservice，failurePolicy=Fail。
3. operator 没有 batch scheduler 参数，Ray Pod 的 schedulerName 全是 default-scheduler。
4. 实测创建三种 Ray 资源，均未被拦截或挂起。
5. 结论：**有 webhook ≠ 已启用 Ray 集成。**

**怎么选。** 下表是按层推导的，不是官方推荐；官方没有 Kueue + Volcano 组合方案，这一行只是层次上的推论。选型时先问清楚哪一层真的缺能力：缺配额与排队，就补 Kueue；缺整组同时调度，就补 Pod 调度器；两者都缺，才需要两层叠加，并在测试集群里验证它们的交互。

| 约束 | 先配什么 | 理由 |
| --- | --- | --- |
| 只要配额与排队，不要整组起 | Kueue 加队列标签，batchScheduler 留默认 | 准入归 Kueue，不需要 Pod 调度器 |
| 需要 head 与 worker 整组同时起 | Kueue 加 Volcano 或 Kai | 准入归 Kueue，gang 归 Pod 调度器；官方无此组合方案 |
| 只要 gang，不要 Kueue 配额 | batchScheduler 选 volcano、kai-scheduler 等 | 只解决 Pod 层的整组调度 |
| RayService 要 gang | 先核实 Volcano 的 RayService 支持 `[待核实]` | 代码与文档对此不一致，不能直接照文档配 |
| 已有 Volcano 或 Kai 队列 | 先复用现有队列与优先级 | 避免两套配额语义并存 |

**容易走错的地方。**

- 把 Kueue 当成 batchScheduler 的一个取值，写进 schedulerName。
- 看见 webhook 就认为 Ray 已经受 Kueue 管理，应以队列标签与 Workload 状态为准。
- RayCluster 闲置时仍占配额，忘了删除，别的作业就排不进去。
- 只读文档，就假定 Volcano 支持 RayService；代码侧的限制要一并看。
- 把 Kueue 的配额数字当成节点数字。配额说的是可准入的资源上限，节点上是否放得下，要看 Pod 调度器与节点的实际容量。
- 忘了 RayJob 的 `shutdownAfterJobFinishes` 要设为 true，Kueue 管理下的作业会不符合限制而无法按预期收尾。

**一句话检验：** 一个已设队列标签的 RayJob 已经被 Kueue 放行，但 Pod 仍 Pending，先查哪一层，并说明为什么。

**一句话复述：** Kueue 决定能不能开始，batchScheduler 决定 Pod 能不能一起起来，Ray 的 DEFAULT 决定 task 落在哪个节点。

**延伸阅读。**

- [Kueue 概览](https://kueue.sigs.k8s.io/docs/overview/) —— 「does not replace any existing Kubernetes components」的出处，先确认 Kueue 的边界。
- [Ray 文档：Kueue 集成](https://docs.ray.io/en/latest/cluster/kubernetes/k8s-ecosystem/kueue.html) —— 与 Kueue 配合时 KubeRay 侧不需要 batchScheduler 设置。
