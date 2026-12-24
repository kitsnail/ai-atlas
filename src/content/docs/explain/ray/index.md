---
title: Ray 怎么跑：一个调用，五个站
description: Ray 的一次调用先返回对象引用，结果留在节点共享内存，调度按逻辑资源记账，故障边界由 owner 与 GCS 划定，KubeRay 把进程装进 Pod。
stage: budding
sidebar:
  order: 0
---

Ray 的主线只有一条：一次 `@ray.remote` 调用先返回对象引用（ObjectRef），结果作为不可变对象留在节点共享内存；调度按逻辑资源记账，owner 与全局控制存储（Global Control Store，GCS）划定故障边界。

架在 Core 之上的四个库共用这套机制，KubeRay 则把整套进程装进 Kubernetes Pod。图 1 把中央的一次调用和外围五站放在一起：中央三行是调用留下的三个结果，外围五站按编号依次展开。

<figure class="atlas-figure">
  <img src="/diagrams/ray/overview-map.svg" alt="Ray 五站地图：中央是一次远程调用，它返回 ObjectRef，结果成为不可变对象，资源按逻辑令牌计量；周围五个站点依次为编程模型、运行时与调度、对象与故障、四个上层库、KubeRay。" />
  <figcaption>图 1　看的是一次远程调用如何分出五个站，每个站接住它留下的一个结果。</figcaption>
</figure>

为什么是这个次序：先讲 Core 的 task、actor 与对象，再看调度与故障，接着看建在 Core 上的四个库，最后看这些进程如何进入 Kubernetes。每一站只答一个问题，前一站的结论是后一站的前提。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [编程模型](/explain/ray/programming-model/) | `.remote()` 立即返回 ObjectRef；task 无状态，actor 把状态留在进程里，故障后两者处理不同 |
| 2 | [运行时与调度](/explain/ray/runtime-and-scheduling/) | 调度先筛可行节点再选一个；资源是记账的令牌，autoscaler 只按令牌缺口扩容 |
| 3 | [对象与故障](/explain/ray/object-store-and-faults/) | 结果留在节点共享内存、按需拉取；owner 挂了对象找不回，GCS 挂了集群跟着失败 |
| 4 | [四个库](/explain/ray/ecosystem/) | Train、Tune、Serve、Data 各是 Core 上的一层约定，共享 CPU 与对象存储内存，因此会互相争抢 |
| 5 | [KubeRay](/explain/ray/kuberay/) | KubeRay 把每个节点变成 Pod；RayCluster、RayJob、RayService 分别管集群、一次作业与在线服务的生命周期 |

按顺序读约需 30–40 分钟，带着问题来可跳站：Q1「一次调用经过哪些对象」走 1→3，Q2「autoscaler 该扩不扩」走 2→5，Q3「三张 CRD 怎么选」走 5→4。

按问题组织的自检题与只读命令见[附录](/explain/ray/appendix/)；调度与队列分层（Kueue 为何不在 `batchScheduler` 取值里）见[专题](/explain/ray/scheduling-and-queueing/)。

**一句话复述。** Python 函数经 `@ray.remote` 变成 task 与 actor，调用先返回 ObjectRef、结果留在节点共享内存；调度按逻辑资源记账，owner 与 GCS 划定故障边界，四个库共用这套机制，KubeRay 把进程装进 Pod。
