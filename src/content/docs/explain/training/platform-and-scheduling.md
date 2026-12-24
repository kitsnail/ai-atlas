---
title: 第 6 站 平台与调度
description: 作业排不上、起不来、跑不满是三件事；三层可观测缺一层，就总有一类故障看不见。
stage: seedling
sidebar:
  order: 6
---

**你到山顶了。** 前面五站都在一台机器或一个作业里，这一站把机器连成集群：作业为什么排不上、起不来、起来了跑不满。

<figure class="atlas-figure">
  <img src="/diagrams/training/observability-and-waits.svg" alt="三层可观测与三种等待的证据对应：作业层、节点层、集群层分别指向排不上、起不来、跑不满的排障证据。" />
  <figcaption>图 1　三层可观测与三种等待各自的证据。</figcaption>
</figure>

**三件必须记住的事。** 一是三层可观测按证据落点切分，缺一层就瞎：作业层在训练框架日志里看现象（排队时长、启动耗时、step time、goodput——有效训练时间占总墙钟的比例），节点层在节点上看硬件错误（XID 是驱动错误码，ECC 是显存纠错计数），集群层在调度器与队列里看配额与碎片。节点层证据不在作业日志里，只盯作业日志永远看不见坏卡。排查顺序固定：作业层发现现象，节点层定位坏件，集群层解释排不上。

二是[整组调度与队列](/explain/training/gang-scheduling-and-queues/)（gang scheduling）保证一组 Pod 同起同落，避免半组占卡死锁：整组要 64 卡、集群只剩 60 卡时，先调度的 60 个 Pod 会占住卡空等永远进不来的 4 个同伴。它只管原子性，不管卡落哪，也不管配额。三是拓扑感知调度管卡在哪：节点按 leaf（同叶子交换机）和 rail（同号网卡平面）分区，作业落同 leaf 同 rail 内只经一台交换机；跨出走 spine 多一跳且带宽摊薄，代价是调度自由度下降、碎片增多。

排不上时，先在队列侧看，别在 Pod 上猜：

```bash
kubectl get workloads.kueue.x-k8s.io -A
```

看到作业名、QUEUE 和 ADMITTED 几列：作业挂在哪个队列、有没有被准入。ADMITTED 为 False 只说明还没轮到，不说明为什么，原因要再 describe 一层：

```bash
kubectl describe workloads.kueue.x-k8s.io <作业名> -n <命名空间>
```

Conditions 里 Admitted 为 False，Events 给出原因，形如 `insufficient quota`。Pending 有两种：队列里排在前面、已占到配额的作业还在跑，等它结束就自动前进；前面没有更早的作业却还在 Pending，那就是配额本身小于作业，只能人去加。

**代价与征兆。** 整组调度避免死锁，代价是大作业久等、小作业被饿，表现为集群有空卡却 Pending。[配额与抢占](/explain/training/quota-and-preemption/)换来多租户隔离，代价是抢占后进度重来。拓扑感知稳住跨机性能，代价是约束变紧、碎片增多，散落单卡凑不出 rail 整组，利用率看着低。跑不满另一半来自慢节点：同步数据并行每 step 等全组 all-reduce，节奏由最慢卡决定，其余卡空等掉利用率；证据是 step time 分布的拖尾或抖动，定位机器后再回节点层查 XID 与 ECC。

**容易走错的地方。** Pod 处于 Running 就当作业在跑：容器起到第一个 step 之间还有拉镜像、加载权重、建通信组。只看 GPU 利用率判断集群健康：高可能是排队，低可能是碎片。以为整组调度能解决所有等待：它不解决配额，也不解决拓扑。不采集 XID 与 ECC：节点层的故障只能靠猜。

**一句话检验：64 卡的作业 Pending 两小时，五分钟内怎么区分是配额、碎片还是拓扑约束？** 答案在这一页：看准入结果和调度事件——配额不足写在 workload 的事件里，形如 `insufficient quota`；碎片表现为有空闲卡但凑不出连续的整组；拓扑约束写在调度器的事件里，说清楚哪条约束没满足。三种都表现为 Pending，只有证据不同。一句话复述：作业层看进度，节点层看坏件，集群层看位置；排不上查队列，起不来查事件，跑不满查分布。六站到这里结束，回到地图，或者直接走附录的三条路线。

**延伸阅读。**

- [Kueue 概念文档](https://kueue.sigs.k8s.io/docs/) —— 队列、配额、准入的先后顺序；配多租户队列前读。
- [Kueue 拓扑感知调度](https://kueue.sigs.k8s.io/docs/concepts/topology_aware_scheduling/) —— 拓扑约束怎么表达、代价是什么；作业明明有空卡却排不进时读。
- [JobSet](https://jobset.sigs.k8s.io/) —— 多机作业的最小抽象；多机作业起不来时读。
