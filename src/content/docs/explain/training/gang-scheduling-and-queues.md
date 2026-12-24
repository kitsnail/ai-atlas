---
title: 专题：成组调度与队列准入怎么防半组死锁
description: 成组调度分两道门：上游由 Kueue 在队列配额层整组准入，下游由 Volcano / Coscheduling PodGroup 在调度绑定层按 minMember 原子放行。
stage: seedling
sidebar:
  order: 7
---

一组分布式训练 Pod 必须同时拿到卡，否则先启动的那一半会占着 GPU 空等同伴。成组调度（gang scheduling）就是为此而生，生产中它通常由**上游队列配额准入**与**下游调度绑定层**前后衔接完成。调度器的整体位置见[平台与调度](/explain/training/platform-and-scheduling/)，本页只拆这两道门怎么防死锁。

**问题出在逐个放行。** Kubernetes 默认调度器按 Pod 逐个评估绑定。多个多机作业并发提交时，先被绑定的 Pod 占住节点空等同伴，两个作业各自握着对方缺的几张卡，谁也凑不齐、谁也不肯松手，资源浪费就变成半组死锁。上游原生的 workload / gang KEP 仍在演进中，生产主流靠队列准入控制器与成组调度器配合，把「整组一起」的判断提前卡住。

**上游：队列配额准入（Kueue）。** Kueue 把第一道门放在 Pod 创建之前。它的准入单元是 `Workload`，其中的 `podSets` 描述各组同质 Pod 及其数量。提交后作业先保持挂起（`suspend: true`），`ClusterQueue` 核对配额与排队顺序，只有整组配额一次性预留成功，才解除挂起（`suspend: false`）放行创建 Pod。默认按全部 `podSets` 的满额 `count` 预留，同时也支持在 `PodSet` 上配置 `minCount`，作为 Partial Admission 的弹性下限。卡在这一层时，Pod 根本还没创建，排查要看 `Workload` 的 `Admitted` 条件与事件，而不是去翻 Pod。

**下游：调度绑定层（Volcano / Coscheduling）。** 拿到队列配额只是过了账面关，落到物理节点时仍可能因碎片或拓扑约束凑不齐整组。这一层由 **Volcano** 或 **Coscheduling** 插件通过 `PodGroup` 对象的 `minMember` 字段把关：调度器以整个 `PodGroup` 为单位评估节点，能一次凑齐 `minMember` 个成员才原子绑定，否则全部留在 `Pending`，切掉「先绑一半占着卡」的中间态。卡在这一层时，Pod 已存在但停在 `Pending`，排查入口是 `PodGroup` 状态与调度器事件。

<figure class="atlas-figure">
  <img src="/diagrams/training/gang-scheduling-and-queues.svg" alt="作业提交后先经上游 Kueue 队列配额准入，再经下游 Volcano / PodGroup 调度绑定层，最后整组同时运行" />
  <figcaption>图 1　先上游队列准入、再下游节点成组绑定；卡在哪一道门，就去查哪一层对象。</figcaption>
</figure>

**两条只读命令先分清卡在哪一层。** 在启用 Kueue 的集群里，先看 `Workload` 是否已经 `ADMITTED=True`；若为 `False`，用 `describe` 看 `Conditions` 与 `Events`（常见如 `insufficient quota`）。若已准入但 Pod 仍 `Pending`，再往下查 `PodGroup` 与节点调度事件。

```bash
kubectl get workloads.kueue.x-k8s.io -A
kubectl describe workloads.kueue.x-k8s.io <作业名> -n <命名空间>
```

**一句话复述。** 先由 Kueue 在上游按队列配额整组准入（支持 `podSets` 满额与 `minCount` 弹性下限），再由 Volcano / Coscheduling `PodGroup`（`minMember`）在下游原子绑定节点，半组死锁在这两道门之间被彻底截断。

延伸阅读：[Kueue Concepts — Workload & Partial Admission](https://kueue.sigs.k8s.io/docs/concepts/workload/)、[Volcano Gang Scheduling & PodGroup](https://volcano.sh/en/docs/podgroup/)。
