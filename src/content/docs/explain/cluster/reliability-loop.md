---
title: 可靠性闭环：坏卡和掉线的节点，发现、摘除、恢复各归谁
description: 设备与节点出问题时，发现、摘除、恢复三段各归不同机制；越靠近硬件证据越足，越靠近调度决定权越大。
stage: seedling
sidebar:
  order: 5
---

训练跑几天，卡会坏，节点会掉，任务会卡在半路。从出事到任务接着跑，要过三段：发现、摘除、恢复。三段各归不同的机制，前一段没有给出的东西，后一段拿不到。这条链有一个方向：越靠近硬件，证据越充分；越靠近调度，决定权越大。

**第一段，发现。** 设备坏了不会通知任何人，信号要从驱动和监控里读出来。Xid 是驱动写进内核日志的错误编号，要配上设备标识才能指到某一张卡；nvidia-smi 能查到更完整的属性与 ECC 计数；DCGM 的健康监控用被动的字段观察，适合持续盯。这一段离硬件最近，证据最实，但它只产生信号，不做判定。日志里出现一行 Xid，并不等于集群已经知道这张卡不能用。

**第二段，摘除。** 判定要先落成一个对象，动作才有地方挂。kubelet 把节点的健康状况写进 Node 的 condition，控制面按 condition 给节点打上 taint，调度器看的是 taint，不看 condition。设备插件走的是另一个落点：发现坏卡上报 `Unhealthy` 时，`status.capacity` 仍保持物理总卡数不变，只有 `status.allocatable` 扣减，排查时只看 `capacity` 会漏掉坏卡；它既不是 condition，也不是 taint，所以新 Pod 排不进来，在跑的 Pod 却不会因此被驱逐。这一段离调度最近，决定权最大，它决定谁挡新 Pod、谁把在跑的 Pod 赶走。taint 的效果分两档：NoSchedule 只挡新 Pod，NoExecute 会赶走不容忍的 Pod，两者轻重不同。

**"看到坏卡"与"决定摘掉它"不是同一件事。** 前者是证据，后者是动作。证据可能是 volatile 计数，也可能是一行日志，而 volatile 计数在没有活跃客户端时会被重置，读到的 0 不代表历史干净。证据分两类：Xid 行、驱动输出、DCGM 指标只留在日志与监控里，不落对象；Event 虽是对象，但有保留期，只能当线索。判定作出后才落在对象状态上，即 Node 的 condition、taint 与 allocatable，查状态时看的是这些字段。摘掉一台机器要动调度与驱逐，会影响同节点上的其他 Pod；PodDisruptionBudget 还会阻止会让健康副本跌破预算的驱逐。所以判定要先写成对象，动作再由控制面按对象执行，不能让一行日志直接驱逐 Pod。

**第三段，恢复。** 被摘掉的 Pod 会被重建，但重建是从头开始。Job（跑到完成为止的工作对象）管重试与退避，backoffLimit 是重试次数上限，默认 6；训练脚本管的是进度，只有 checkpoint 能让任务接着跑。恢复之所以依赖 checkpoint，是因为调度层只能重启 Pod，不能替训练保存中间状态，保存与读回都要脚本自己实现。checkpoint 的存法见[checkpoint](/explain/storage/checkpoint/)，训练侧的续跑见[容错与恢复](/explain/training/fault-tolerance/)。存盘间隔决定最坏丢多少，官方只给示例，取值是训练团队的选择。

<figure class="atlas-figure">
  <img src="/diagrams/cluster/reliability-loop.svg" alt="证据不落对象、判定落到 Node 的两个字段、被摘掉的 Pod 从头重建的三段关系" />
  <figcaption>图 1　三段各落在哪里：证据只是信号，判定才写进对象。</figcaption>
</figure>

可以用一条只读命令看第二段的落点：

```bash
kubectl get node <节点名> -o jsonpath='{range .spec.taints[*]}{.key}{" "}{.effect}{"\n"}{end}'
```

输出每行是一个 taint 的键与效果，形如 `node.kubernetes.io/unreachable NoExecute`（示例值）。看到这类健康相关的 taint，说明判定已经落到对象上；没有任何 taint，只说明控制面没有据此判定，不能据此断定设备健康。设备插件那一支不打 taint，落点在 status.allocatable，要另外查。

**一句话复述。**发现靠驱动与监控，摘除归控制面，恢复靠 checkpoint 与重试，三段断在哪一段，任务就停在哪一段。

**延伸阅读。**[Kubernetes Taints and Tolerations](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/)；[NVIDIA DCGM 文档](https://docs.nvidia.com/datacenter/dcgm/latest/user-guide/index.html)。
