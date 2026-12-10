---
title: 配额、借用与抢占：份额是一笔账，记账的地方在队列层
description: 份额要先写成队列对象才能记账；借用与抢占是同一笔账的两种写法，而抢占只能在队列层判定谁该让路。
stage: seedling
---

多个团队共用一个资源池时，份额先要被写进能记账的对象，借用与抢占都是这本账上的两种写法。Kubernetes 原生的配额（quota，即 ResourceQuota）只把额度钉在命名空间（namespace）上，超限的请求直接以 403 被拒。它知道的是"这个命名空间用了多少"，不知道团队之间谁借了谁的空闲额度，所以原生这一层没有借用，也没有回收。要让一群人的份额能互借、能收回，就得有一层队列对象持有账本，Kueue 的 ClusterQueue 与 Volcano 的 Queue 都是这一层。

<figure class="atlas-figure">
  <img src="/diagrams/training/quota-and-preemption.svg" alt="原生配额只钉命名空间，账本在队列上，cohort 内互通空闲额度，抢占回收超额" />
  <figcaption>图 1　账记在哪一层，决定了借用和回收有没有地方发生。</figcaption>
</figure>

**先看配额与借用的边界。**Kueue 的 nominalQuota 是某个 ClusterQueue 在某一时刻可用的资源量，相当于这个队列自己的账底。借用（borrowing）只能发生在同一个 cohort 之内，借入上限 `borrowingLimit` 与出借上限 `lendingLimit` 都相对同 cohort 其他队列未用的名义额度而言。所以借用的边界有两条：借的只能是别人没用的那部分，而且不超过两个上限。cohort 层还能写 nominalQuota，它是叠加在各队列之上的共享池。Volcano 的做法不同，它不记借据，队列超出 deserved（该队列按份额应得的那一份）的部分随时可以被回收。

```bash
kubectl get clusterqueues.kueue.x-k8s.io <队列名> -o yaml
```

这条命令只读。在输出的 spec 下，找 cohort 与 nominalQuota 两项，就能看出这个队列有没有账底、能不能借（字段名以所装 Kueue 版本为准）。

抢占为什么只在队列层判得动，要看它需要知道什么。判断"这个作业该不该让路"，要同时知道它属于哪个队列、该队列在借多少、同 cohort 的其他队列占了多少。默认调度器接到的是单个 Pod，它只认 Pod 自带的优先级（PriorityClass），找的是能放下这个 Pod 的节点，移走更低优先级的 Pod。它没有"团队这一轮用了多少"这个概念，因此它的抢占判的是"放不放得下"，不是"这个队列该不该让路"。Kueue 的让路单位是已准入（admitted）的 Workload，整体驱逐，候选由 withinClusterQueue、reclaimWithinCohort、borrowWithinCohort 三个字段限定，默认都是 Never，也就是不抢。

借出去的资源要收回来，先动的是超额借用的一方，而不是账上属于自己的额度。Kueue 只在两类情形下抢占：同属一个 ClusterQueue 且优先级更低；或同属一个 cohort，且被抢者所在队列对双方都需要的资源用量超过了 nominalQuota。启用 Fair Sharing 后，Kueue 为每个队列算出 share value（公平分享下算出的占用比值，越大越让路），抢占先找 share value 最高的队列里的 Workload。Volcano 的 reclaim 也是同一个方向，它优先回收超过 deserved 的部分。两家的共同点是：收回时只动借用方的超额部分。

被抢的代价落在任务身上。被抢占的 Pod 拿到自己请求的优雅终止期（文档默认 30 秒），期内未退出就被强制终止；要等所有受害者都离开，抢占者才能被调度上去。PodDisruptionBudget 只是尽力而为，找不到不被破坏的受害者时抢占照样发生。被抢的 Pod 会带上 DisruptionTarget 条件，reason 可为 PreemptionByScheduler，这是事后排查的依据。Kueue 与 Volcano 的官方原文停在驱逐与回收这一步，被抢之后怎样回到队列、怎样重新排队，文档没有写。

**一句话复述。**份额记在队列上，借用是账上空闲额度的互通，抢占是超额借用与同队列低优先级的回收，代价落在被抢的任务身上。

来源：chip-to-cluster 的对应页面与正文引用的官方文档。
