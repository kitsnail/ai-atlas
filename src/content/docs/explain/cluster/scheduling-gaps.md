---
title: 调度器为什么要为训练任务补四处
description: 默认调度器按单个 Pod 找节点，成组训练要在配额、排队、成组绑定、抢占四处各补一道，缺哪一道，表现各不相同。
stage: seedling
sidebar:
  order: 3
---

默认调度器的决策单位是单个 Pod：找节点、打分、绑定，再看下一个。分布式训练却是一组 Pod 一起才能推进，且多团队共用资源。因此要在四处各补一道：配额定份额，排队定次序，成组绑定定进退，抢占定让路。读完应能说清四处各解什么问题、单 Pod 视角为何不够，以及哪些缺失会让 Pod 停在 Pending。

**调度器缺的是层级。**单 Pod 视角不够，原因在于调度器没有「作业」和「份额」这两个对象。它看到的只是一个 Pod 的请求，无从判断这个 Pod 属于哪个作业、该作业所在团队还剩多少额度、同组的兄弟排不排得进来。于是每个 Pod 各自成功或各自失败，中间没有一个地方能把它们当作一件事来决定。四处补的，正是这个缺失的层级。

配额这一处的对象是命名空间或资源池。Kubernetes 原生只有命名空间级的 ResourceQuota，它限制该命名空间能请求的总量，违反时在创建请求阶段就以 HTTP 403 拒绝，不会进入等待。要表达「这个团队的池子名义上有多少、能从别处借多少」，需要 Kueue 的集群队列（ClusterQueue）：nominalQuota 是池子的名义配额，borrowingLimit 是它可从同一 cohort（共享借用的队列组）里的其他队列借用的上限。配额在作业准入时判断，而不是在单个 Pod 上判断，所以配额不足时作业保持挂起，Pod 可能根本还没有创建。

排队回答的是另一件事：配额排满以后，谁先轮到。配额定的是上限，队列定的是次序，二者不能互相替代。Kueue 用命名空间内的本地队列（LocalQueue）把作业指向某个集群队列，用户只需提交到本地队列；Volcano 的 Queue 则是一组 PodGroup（即一组需一起调度的 Pod）的集合，采用 FIFO。排队不增加资源，只决定先后。

成组绑定回答的是原子性。分布式训练要求全部 Pod 同时运行才能推进，半组先起来只会占着资源干等。Kubernetes 默认调度器仍按单 Pod 逐个绑定，集群生产中的成组调度（Gang Scheduling）与队列级配额抢占主要由 **Kueue**、**Volcano** 或 `scheduler-plugins`（Coscheduling `PodGroup`）承担，上游原生 workload/gang 能力仍在 KEP 演进中。例如 Volcano 的 PodGroup 用 `minMember` 表达最小人数，不足就一个都不绑定；Kueue 默认要求作业全部 pod sets 的配额能一次性预留，才解除挂起。这一处只管整组进退，不管卡落在哪。

抢占回答的是资源紧时谁让路。默认调度器的抢占按 Pod 进行：找不到满足要求的节点时，移走该节点上优先级更低的若干 Pod，让它落上去；被移走的 Pod 有优雅终止期（默认 30 秒），PodDisruptionBudget 只是尽力遵守。Kueue 则在作业粒度上判断：同一队列内，优先级低的作业可被抢；同一 cohort 内，若某队列用量超过 nominalQuota，它可以被收回。被抢占的作业要重新排队，是否丢进度取决于它有没有存检查点。

**现象归类。**四处里，哪些不满足会表现为 Pod 一直 Pending？Kueue 下配额不足，表现为作业挂起、Pod 不存在；命名空间配额超限，表现为创建被拒；排队靠后，表现也是作业未准入。这三种都没有 Pod 进入调度。真正让 Pod 停在 Pending 的有两处：一是成组绑定，凑不够最小人数时整组都不绑定，每个 Pod 都停在 Pending；二是抢占，高优先级 Pod 找不到可让出的节点时同样停在 Pending。被抢占的已运行 Pod 则是被驱逐、终止，Kueue 下整个作业回队列重排。

**命令判读。**查证时，第一条命令列出停在 Pending 的 Pod；如果目标作业的 Pod 一个都不在列表里，问题在配额或排队，应去查作业本身。第二条命令看 Events 段：出现 FailedScheduling 且带有 `Insufficient` 加资源名，说明资源不够。但 `Insufficient` 分不清是整组凑不齐还是单纯缺卡，要结合作业的最小人数与同组已绑定 Pod 数来判断。命令如下：

```bash
kubectl get pods -n <命名空间> --field-selector=status.phase=Pending
kubectl describe pod <Pod名> -n <命名空间>
```

**一句话复述。**配额定份额，队列定次序，成组定进退，抢占定让路；默认调度器只看见一个 Pod，这四件事都要在它外面补上。

**延伸阅读。**[Kueue 官方文档](https://kueue.sigs.k8s.io/docs/overview/)；[Volcano 官方文档](https://volcano.sh/en/docs/)。
