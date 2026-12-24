---
title: 专题：成组调度与队列准入怎么防半组死锁
description: 成组调度分两道门：上游由 Kueue 在队列配额层整组准入，下游由 Volcano / Coscheduling PodGroup 在调度绑定层按 minMember 原子放行。
stage: budding
sidebar:
  order: 7
---

:::note[核心结论]
多机训练必须整组同时拿卡，否则先启动的 Pod 会占着 GPU 空等同伴形成死锁。生产靠**上游 Kueue 队列配额准入**与**下游 PodGroup 原子绑定**两道门截断半组死锁。
:::

<figure class="atlas-figure">
  <img src="/diagrams/training/gang-scheduling-and-queues.svg" alt="作业提交后先经上游 Kueue 队列配额准入，再经下游 Volcano / PodGroup 调度绑定层，最后整组同时运行" />
  <figcaption>图 1　先上游队列准入、再下游节点成组绑定；卡在哪一道门，就去查哪一层对象。</figcaption>
</figure>

## 默认逐个绑定会半组死锁，生产靠上下游两道门先后把关

Kubernetes 默认调度器按 Pod 逐个绑定，多机并发提交时会互相占卡死锁；上游原生 workload / gang KEP 仍在演进，生产靠两道门把关：

| 层级 | 机制与核心字段 | 拦住什么 | 卡住时现象与排查入口 |
| --- | --- | --- | --- |
| **上游：队列配额准入** | Kueue `Workload`（`podSets`、`ClusterQueue`、`suspend: true` → `false`） | 配额不足时拦在 Pod 创建之前 | Pod 尚未创建；查 `Workload` 的 `Admitted` 条件与事件 |
| **下游：调度绑定层** | Volcano / Coscheduling `PodGroup`（`minMember` 原子绑定） | 碎片或拓扑不足时截断半组占卡 | Pod 已建但全停 `Pending`；查 `PodGroup` 状态与调度器事件 |

## 上游管账面配额与弹性下限，下游管物理节点原子落位

提交后 Kueue 先挂起作业（`suspend: true`），`ClusterQueue` 核对配额与排队顺序，整组预留成功再解除挂起（`suspend: false`）放行建 Pod。

默认按 `podSets` 满额 `count` 预留，也支持在 `PodSet` 配 `minCount` 作为 Partial Admission 弹性下限。

过了账面关不代表节点能凑齐整组。物理机常因碎片或拓扑约束凑不满，Volcano / Coscheduling 按 `PodGroup` 的 `minMember` 原子绑定，否则全留 `Pending`。

## 现场两条只读命令先分清卡在队列准入还是节点绑定

```bash
kubectl get workloads.kueue.x-k8s.io -A
kubectl describe workloads.kueue.x-k8s.io <作业名> -n <命名空间>
```

先看 `ADMITTED`：`False` 就 `describe` 查 `Conditions` 与 `Events`（如 `insufficient quota`）；已 `True` 但 Pod 仍 `Pending`，再查 `PodGroup`。

:::caution[三个容易踩的成组调度误判]
- **装了 Kueue 就不会半组死锁** → Kueue 只卡队列账面配额，缺下游 `PodGroup` 仍会因节点碎片先绑一半占卡。
- **作业一直不建 Pod 是调度器坏了** → 多半是 Kueue 保持 `suspend: true` 排队等配额，先查 `Workload` 而非 Pod。
- **成组调度只能死等满额** → Kueue 支持在 `PodSet` 配 `minCount` 启用 Partial Admission，允许弹性作业按最低规模先跑。
:::

**一句话复述。** 上游 Kueue 按配额准入（支持 `podSets` 与 `minCount`），下游 `PodGroup`（`minMember`）原子绑定，截断半组死锁。

**自检：作业已提交但连 Pod 都没创建，排查应先查哪一层、看哪个字段？**

<details>
<summary>核对思路</summary>

先查上游 Kueue `Workload`，而非 Pod 或 `PodGroup`。看 `ADMITTED` 是否为 `False`，再 `describe` 查 `Conditions` 与 `Events`，确认 `ClusterQueue` 尚未解除 `suspend: true`。

</details>

配额借用与抢占顺序见 [配额与抢占](/explain/training/quota-and-preemption/)，调度器在训练平台中的整体位置回到 [第 6 站 平台与调度](/explain/training/platform-and-scheduling/)。

**延伸阅读。**

- [Kueue Concepts — Workload & Partial Admission](https://kueue.sigs.k8s.io/docs/concepts/workload/) —— 上游队列配额准入与弹性下限机制。
- [Volcano Gang Scheduling & PodGroup](https://volcano.sh/en/docs/podgroup/) —— 下游 `PodGroup` 与 `minMember` 原子绑定。
