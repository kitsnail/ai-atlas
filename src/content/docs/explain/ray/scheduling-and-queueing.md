---
title: 专题 调度与队列：Kueue 不是调度器
description: Kueue 决定 Ray 工作负载能不能开始，不选节点；batchScheduler 填的是 schedulerName，只能选 Pod 调度器，两者不在同一层。
stage: seedling
sidebar:
  order: 6
---

**你在哪。** 前五站讲的是 Ray 的编程模型、运行时与调度、对象与故障、四个库，以及 KubeRay 的落地；到了多租户集群，问题变成多个 Ray 作业如何排队，以及整组 Pod 能否一起起来（gang scheduling，即整组同时调度）。这里常见一个困惑：KubeRay 的批调度器选项里没有 Kueue，但线上集群里 Kueue（Kubernetes 原生的配额与排队系统）的 webhook 却常覆盖 `ray.io` 资源。下面先把层次拆开，再给通用排查方法。

<figure class="atlas-figure">
  <img src="/diagrams/ray/scheduling-layers.svg" alt="四层调度示意：用户先提交带队列标签且 suspend 为 true 的 Ray CR，经 Kueue 评估配额准入并将 suspend 置为 false 后，KubeRay operator 才创建 Head 与 Worker Pods，再交由 Pod 调度器绑定节点与 Ray 调度器放置 task。" />
  <figcaption>图 1　自上而下回答四个问题：能不能开始，起哪些 Pod，Pod 落哪，task 落哪。用户先交挂起的 CR，Kueue 放行后 operator 才建 Pod。</figcaption>
</figure>

**四层，各管一件事。**

| 层 | 组件 | 决定什么 | 不决定什么 |
| --- | --- | --- | --- |
| 准入／队列 | Kueue | Workload 能否开始，排队、配额、优先级 | Pod 落在哪个节点 |
| 声明／翻译 | KubeRay operator | 把 RayCluster、RayJob 等 CR 转成 Pod，并按 batchScheduler 设置 schedulerName | 节点容量是否足够 |
| Pod 调度 | kube-scheduler，或 Volcano、YuniKorn、Kai、scheduler-plugins | Pod 落到哪个节点，gang 在这一层实现 | 作业是否被准入 |
| 任务放置 | Ray 调度器（DEFAULT／SPREAD） | task 与 actor 在已有节点上的位置 | Pod 何时启动 |

**为什么列表里没有 Kueue。** Kueue 管配额、排队与准入，决定作业何时启动，不负责 Pod 调度。官方原话是「Kueue does not replace any existing Kubernetes components」，放行后 Pod 仍由调度器绑定节点。`batchScheduler` 填的是 `schedulerName`，只能选 Pod 调度器，因此不含 Kueue。Kueue 放行后若 Pod 仍 Pending，问题多在第三层的节点容量或 gang 条件。

**四个取值各自做什么。**

| 取值 | 做什么 | 版本与限制 |
| --- | --- | --- |
| volcano | 写 schedulerName=volcano，建 PodGroup（名为 `ray-<name>-pg`），minMember 为期望副本数加 1 | 需先装 Volcano；RayJob 1.6+；上游文档曾提及 RayService，但 KubeRay Volcano 插件控制器仅调谐 RayCluster 与 RayJob，RayService 需在其底层 RayCluster 层验证而非直接依赖顶层注解 |
| yunikorn | 靠 RayCluster 标签 `ray.io/gang-scheduling-enabled=true` 与队列标签，创建占位 Pod 做 gang | 1.2.2+，alpha；RayJob gang 需 1.6+；文档未写 Pod 的 schedulerName |
| kai-scheduler | PodGrouper 自动做 gang；RayCluster 必须带 `kai.scheduler/queue` 标签 | 1.6+；缺标签则 Pod 一直 Pending；RayJob K8sJobMode 不支持 |
| scheduler-plugins | Pod 带 `scheduling.x-k8s.io/pod-group` 标签，由 PodGroup 实现 gang | 仅 single scheduler mode，1.4.0+；文档只写 RayCluster |

**Kueue 管什么、不管什么。** Kueue 通过 `kueue.x-k8s.io/queue-name` 标签选队列，用 ClusterQueue（集群级队列，定义用量上限）与 LocalQueue（命名空间级队列）做配额与排队；对 RayJob 与 RayCluster 的接管方式是控制 spec.suspend。Workload 整体预留配额后才放行，这保证了 head 与 worker 不会被零散放行，但它不保证节点容量，那一层仍要靠 Pod 调度器。读文档时注意区分「整体准入」与「整组落点」两件事，前者是 Kueue 的职责，后者不是。

- 版本：RayJob、RayCluster 需 Kueue ≥0.6.0、KubeRay ≥1.1.0；RayService 需 Kueue ≥0.17.0、KubeRay ≥1.3.0。
- 限制：不能复用已有 RayCluster；单 Workload 最多 18 个 PodSet，即 worker 组最多 17 个；RayJob 需 `shutdownAfterJobFinishes=true`；RayCluster 存在期间一直占配额；Kueue 不选节点。

**线上怎么判断当前集群接了哪一层。** 别只看 webhook，按三步只读核对：

1. 查 CRD 与 Kueue 配置：`kubectl get crd | grep -E 'kueue|volcano'` 看装了哪套组件，再查 Kueue 的 `integrations.frameworks` 是否含 `ray.io/rayjob`、`ray.io/raycluster`（有 webhook 不等于启用了 Ray 集成）。
2. 查 KubeRay operator 参数：看 Deployment args 是否带 `--enable-batch-scheduler` 或 `--batch-scheduler=<名>`；未配时 Pod 默认走 `default-scheduler`。
3. 查资源状态：交带 `kueue.x-k8s.io/queue-name` 标签的测试 CR，看是否生成 `Workload` 且初始 `spec.suspend: true`，或看 Pod 的 `schedulerName` 与 `PodGroup`。

**怎么选。** 下表按层推导，非官方推荐；官方无 Kueue + Volcano 组合方案。先问哪一层缺能力：缺配额与排队补 Kueue，缺整组调度补 Pod 调度器，两者都缺再叠加并在测试集群验证交互。

| 约束 | 先配什么 | 理由 |
| --- | --- | --- |
| 只要配额与排队，不要整组起 | Kueue 加队列标签，batchScheduler 留默认 | 准入归 Kueue，不需要 Pod 调度器 |
| 需要 head 与 worker 整组同时起 | Kueue 加 Volcano 或 Kai | 准入归 Kueue，gang 归 Pod 调度器；官方无此组合方案 |
| 只要 gang，不要 Kueue 配额 | batchScheduler 选 volcano、kai-scheduler 等 | 只解决 Pod 层的整组调度 |
| RayService 要 gang | 在底层 RayCluster 层验证 Volcano 配置 | 插件控制器仅调谐 RayCluster 与 RayJob，不能直接依赖顶层注解 |
| 已有 Volcano 或 Kai 队列 | 先复用现有队列与优先级 | 避免两套配额语义并存 |

**容易走错的地方。**

- 把 Kueue 当成 batchScheduler 的取值写进 schedulerName。
- 看见 webhook 就认为 Ray 已受 Kueue 管理，应以队列标签与 Workload 状态为准。
- RayCluster 闲置仍占配额，忘了删除会阻塞其他作业。
- 直接照文档给 RayService 配 Volcano 顶层注解，忽略控制器仅调谐 RayCluster 与 RayJob。
- 把 Kueue 配额当成节点容量，节点放不放得下要看 Pod 调度器。
- 忘了将 RayJob 的 `shutdownAfterJobFinishes` 设为 true，导致无法按预期收尾。

**一句话检验：** 一个已设队列标签的 RayJob 已经被 Kueue 放行，但 Pod 仍 Pending，先查哪一层，并说明为什么。

**一句话复述：** Kueue 决定能不能开始，batchScheduler 决定 Pod 能不能一起起来，Ray 的 DEFAULT 决定 task 落在哪个节点。

**延伸阅读。**

- [Kueue 概览](https://kueue.sigs.k8s.io/docs/overview/) —— 「does not replace any existing Kubernetes components」的出处，先确认 Kueue 的边界。
- [Ray 文档：Kueue 集成](https://docs.ray.io/en/latest/cluster/kubernetes/k8s-ecosystem/kueue.html) —— 与 Kueue 配合时 KubeRay 侧不需要 batchScheduler 设置。
