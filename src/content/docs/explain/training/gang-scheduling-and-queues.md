---
title: 成组调度为什么要扣在一处：绑定、准入、字段三种做法的「一起」落在不同位置
description: 要让一组 Pod 同时上线，成组调度（gang scheduling）可以扣在调度绑定、准入控制或对象字段三处之一；队列与配额排在它之后。
stage: seedling
---

一组训练 Pod 必须同时拿到资源，否则先上的那一半会占着卡空等。成组调度（gang scheduling）就是为此而生，但「一起」这个判断可以放在流水线的三个位置：调度绑定、准入控制（admission control，决定作业能不能开始）、对象字段。本页只沿这一条线走，调度器的基本机制见[平台与调度](/explain/training/platform-and-scheduling/)，不再复述。

**问题出在逐个放行。** 标准调度器按 Pod 逐个评估。若多个分布式作业并发提交，先被绑定的 Pod 占住节点空等同伴，两个作业可能各自握着对方所需资源的一部分，谁也凑不齐、谁也不肯松手，这就是死锁。部分调度至多是浪费，两个作业同时在等，浪费就变成僵局。缺的是一处替整组看全局的位置。

**第一处：调度绑定。** K8s 原生的做法把判断放在绑定那一刻：Workload 作为静态策略模板，PodGroup 作为运行时对象，GangScheduling 插件按 minCount 判定，对整组做一次原子决策。原子即整组全绑或全不绑，没有「先绑一半占着资源」的中间态，死锁那半步被切掉。凑不齐时，一个 Pod 都不绑定到节点，Pod 停在 Pending，事件里看得到调度侧的原因。代价是门要先开：该特性自 Kubernetes v1.37 起为 Beta、默认关闭，要为相关组件显式开启 GenericWorkload 特性门控才会生效。

**第二处：准入。** Kueue 把判断放在 Pod 还没被创建的那一刻。它的准入单元是 Workload，里面的 podSets 描述各组同质 Pod 及其数量；默认要求全部 podSets 的配额能一次预留，才解除挂起，因此不会只准入一部分。它没有 minCount 这样的最小数旋钮。失败时 Pod 根本不存在，作业停在准入侧，原因写在 Workload 的条件里，而不是 Pod 上。

**第三处：对象字段。** Volcano 把判断写进描述这组 Pod 的对象本身：PodGroup 的 minMember 写明至少要有多少个 Pod 或任务，由 Volcano 自己的调度器在调度时读取判定。凑不齐时，这个 PodGroup 里没有任何 Pod 被调度。它要求用 Volcano 的调度器，原生工作负载若要纳入同一套批调度，也得经它。三处各自的失败样子不同，排查入口也就不同：绑定处失败看 Pod 的调度事件；准入处失败看 Workload 的 Admitted 条件，此时还没有 Pod；字段处失败看 PodGroup 的状态，所有成员都没被调度。三处也都只解决「同时」，不解决谁先谁后。

<figure class="atlas-figure">
  <img src="/diagrams/training/gang-scheduling-and-queues.svg" alt="作业流水线上的三个扣子位置，各自失败后去看不同对象" />
  <figcaption>图 1　三处扣子在同一条线上，「一起」的判断落在哪一处，排查入口就在哪一处。</figcaption>
</figure>

**队列与配额排在后面。** 成组调度只回答这一组能不能一起上，不回答该排哪个作业、每条队列能占多少卡。队列（queue）决定作业何时被准入，配额（quota）规定一条队列或一个团队最多能占用的资源。两者要等「整组能同时上」这一前提成立以后才有意义：一组凑不齐，排再前的队列也没用；所以它们跟在成组之后，由准入那一层接起来。Kueue 的准入之所以同时看配额与 podSets，正是这个衔接点。用 Kueue 的集群可以直接看准入结果，下面两条只读命令：第一条列出作业挂在哪个队列、ADMITTED 是否为 True；第二条在 Conditions 里看 Admitted 是否为 False，Events 里给出原因，形如 insufficient quota。若用的是 K8s 原生或 Volcano，要去看对应对象的状态。

```bash
kubectl get workloads.kueue.x-k8s.io -A
kubectl describe workloads.kueue.x-k8s.io <作业名>
```

**一句话复述。** 整组要同时上，就扣在绑定、准入、字段三处之一：绑定处看 Pod，准入处看 Workload，字段处看 PodGroup，队列与配额在它们之后决定排谁。

来源：chip-to-cluster 的对应页面与正文引用的官方文档。
