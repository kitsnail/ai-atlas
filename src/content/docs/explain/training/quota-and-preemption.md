---
title: 专题：共享配额借用与抢占怎么定谁让位
description: 份额记在队列层才能互借与回收；Kueue 抢占会把作业重新挂起并自动放回队列，排障需先区分队列配额层与节点调度层两类信号。
stage: budding
sidebar:
  order: 8
---

:::note[核心结论]
多团队共用 GPU 池，份额必须记在队列层才能互借与回收。Kueue 抢占会把作业重新挂起并自动放回队列，排障先分清队列配额层与节点调度层两类信号。
:::

<figure class="atlas-figure">
  <img src="/diagrams/training/quota-and-preemption.svg" alt="原生配额只钉命名空间，账本在队列上，cohort 内互通空闲额度，抢占回收超额" />
  <figcaption>图 1　账记在哪一层，决定了借用和回收有没有地方发生。</figcaption>
</figure>

## 份额记在队列层，空闲卡才能跨队互借与回收

原生 `ResourceQuota` 只把上限钉在命名空间上，超限直接 403，无法记录跨队借用与回收。空闲卡跨队流转与收回需由队列持账：

- **Kueue `ClusterQueue`**：以 `nominalQuota` 为账底，在同 `cohort` 内按 `borrowingLimit`（借入上限）与 `lendingLimit`（出借上限）互借他人未用额度，`cohort` 层也可叠加共享池。
- **Volcano `Queue`**：不记借据，队列超出 `deserved`（应得份额）的用量随时可被回收。

```bash
kubectl get clusterqueues.kueue.x-k8s.io <队列名> -o yaml
```

核对 `spec` 下的 `cohort`、`nominalQuota` 与借出上限，即可确认队列有没有账底、能否跨队互借。

## 抢占先动超额借用或低优作业，被抢后自动挂起回队

判断谁该让位，必须同时看归属队列、借用量与同 `cohort` 占用情况：

- **让位顺序**：Kueue 以已准入 `Workload` 为单位，由 `withinClusterQueue`、`reclaimWithinCohort`、`borrowWithinCohort` 控制（默认均为 `Never`），优先动同队列低优或同 `cohort` 超 `nominalQuota` 借用方；开 Fair Sharing 优先挑 share value 最高队列；Volcano reclaim 优先收超 `deserved` 用量。
- **挂起回队**：Kueue `Evict` 将 Job 重新挂起（`suspend: true`）并销毁 Pod，同时把 `Workload` 自动放回队列（requeued）等下次准入；作业需配合从最新 Checkpoint 恢复。

## 排障先分清 Kueue 队列层与 kube-scheduler 节点层两类抢占信号

| 抢占来源 | 触发条件与对象 | 现场信号 | 排查方向 |
| --- | --- | --- | --- |
| **Kueue 队列配额层** | 队列配额不足或回收超额借用，作用于 `Workload` | `Workload` 条件出现 `Evicted`（`reason: Preempted`），Job 变 `suspend: true` | 查 `ClusterQueue` 配额与抢占策略 |
| **`kube-scheduler` 节点资源层** | 节点不足，按 `PriorityClass` 为单 Pod 腾节点（优雅终止默认 30 秒，PDB 仅尽力而为） | Pod 事件或 `DisruptionTarget` 出现 `Preempted` / `PreemptionByScheduler` | 查节点容量与 `PriorityClass` 配置 |

:::caution[三个容易踩的配额与抢占误判]
- **配了 `ResourceQuota` 就能跨队借卡** → 原生配额只在命名空间层超限 403，必须记账在队列层才能借用与回收。
- **装上 Kueue 就会自动抢占** → 三个抢占策略默认均为 `Never`，未显式开启前不会触发让位。
- **Pod 被驱逐一定是节点资源不够** → `Workload` 的 `Evicted` 属队列层，Pod 的 `PreemptionByScheduler` 才属节点层，调错层无效。
:::

**一句话复述。** 配额记在队列层才能互借回收；Kueue 抢占后挂起回队，排障先分清 `Workload` `Evicted` 与 Pod `PreemptionByScheduler`。

**自检：运行中的训练 Pod 突然被驱逐，如何区分是队列配额抢占还是节点容量抢占？**

<details>
<summary>核对思路</summary>

- 查 `Workload` 与 Job：若出现 `Evicted`（`reason: Preempted`）且 `suspend: true`，属 Kueue 队列层抢占，排查 `ClusterQueue` 配额与策略。
- 查 Pod 事件与 `DisruptionTarget`：若出现 `Preempted` / `PreemptionByScheduler`，属 `kube-scheduler` 节点层抢占，排查节点容量与 `PriorityClass`。

</details>

回到 [第 6 站 平台与调度](/explain/training/platform-and-scheduling/) 继续主线，或查 [附录三条路线](/explain/training/appendix/) 按场景跳转。

**延伸阅读。**

- [Kueue Concepts — Preemption & Cohort](https://kueue.sigs.k8s.io/docs/concepts/preemption/) —— 队列配额借用与抢占规则。
- [Kubernetes — Pod Priority and Preemption](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/) —— 节点层优先级抢占机制。
