---
title: 专题：共享配额借用与抢占怎么定谁让位
description: 份额记在队列层才能互借与回收；Kueue 抢占会把作业重新挂起并自动放回队列，排障需先区分队列配额层与节点调度层两类信号。
stage: seedling
sidebar:
  order: 8
---

多个团队共用一个 GPU 池时，份额先要写进能记账的队列对象，借用与抢占都是这本账上的规则。Kubernetes 原生 `ResourceQuota` 只把上限钉在命名空间上，超限直接 403 拒绝，不知道团队之间谁借了谁的空闲卡，因此没有借用也没有回收。要让空闲配额能跨队流转、需要时再收回，就得靠 Kueue 的 `ClusterQueue` 或 Volcano 的 `Queue` 持账。

<figure class="atlas-figure">
  <img src="/diagrams/training/quota-and-preemption.svg" alt="原生配额只钉命名空间，账本在队列上，cohort 内互通空闲额度，抢占回收超额" />
  <figcaption>图 1　账记在哪一层，决定了借用和回收有没有地方发生。</figcaption>
</figure>

**先看配额与借用的边界。** Kueue 的 `nominalQuota` 是某个 `ClusterQueue` 自己的账底。借用（borrowing）只发生在同一个 `cohort` 之内，`borrowingLimit`（借入上限）与 `lendingLimit`（出借上限）都相对同 `cohort` 其他队列未用的名义额度而言：只能借别人空着的部分，且不超过两个上限。`cohort` 层也可叠加共享池。Volcano 则不记借据，队列超出 `deserved`（按份额应得部分）的用量随时可被回收。用下面这条只读命令检查 `spec` 下的 `cohort` 与 `nominalQuota`，就能确认队列有没有账底、能不能互借：

```bash
kubectl get clusterqueues.kueue.x-k8s.io <队列名> -o yaml
```

**谁该让位，先动超额借用的一方。** 判断「这个作业该不该让路」，必须同时知道它属于哪个队列、借了多少、同 `cohort` 别人占了多少。Kueue 的让位单位是已准入的 `Workload`，候选范围由 `withinClusterQueue`、`reclaimWithinCohort`、`borrowWithinCohort` 三个策略控制（默认均为 `Never`）。触发时只动两类对象：同队列里优先级更低的作业，或同 `cohort` 里对共享资源用量超过 `nominalQuota` 的借用方；启用 Fair Sharing 后，优先从占用比（share value）最高的队列里挑受害者。Volcano 的 reclaim 同样优先回收超出 `deserved` 的部分。

**被抢之后怎么回到队列，以及怎么看信号。** Kueue 抢占（Evict）低优先级或越界借用的 `Workload` 时，会把对应 Job 重新挂起（`suspend: true`）并销毁运行中的 Pod，同时将该 **`Workload` 自动放回队列（requeued）**，等待下一次配额满足时重新准入；训练作业本身则需配合自动从最新 Checkpoint 恢复启动。排障时务必分清两层抢占信号：`Workload` 条件出现 `Evicted`（`reason: Preempted`）来自 **Kueue 队列配额层抢占**，应检查 `ClusterQueue` 配额与抢占策略；而 Pod 事件或 `DisruptionTarget` 条件出现 `Preempted` / `PreemptionByScheduler` 来自 **`kube-scheduler` 节点资源层抢占**（按 `PriorityClass` 为单 Pod 腾节点，优雅终止期默认 30 秒，PDB 仅尽力而为），应排查节点容量与优先级配置。

**一句话复述。** 配额记在队列层才能借用与回收；Kueue 抢占会把 `Workload` 挂起并自动放回队列等下次准入，排障先看 `Workload` 的 `Evicted` 还是 Pod 的 `PreemptionByScheduler`，以此决定调队列配额还是调节点容量。

延伸阅读：[Kueue Concepts — Preemption & Cohort](https://kueue.sigs.k8s.io/docs/concepts/preemption/)、[Kubernetes — Pod Priority and Preemption](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/)。
