---
title: 调度器为什么要为训练任务补四处
description: 默认调度器按单个 Pod 找节点，成组训练要在配额、排队、成组绑定、抢占四处各补一道，缺哪一道，表现各不相同。
stage: budding
sidebar:
  order: 3
---

:::note[核心结论]
Kubernetes 默认调度器只看见单个 Pod，缺「作业」和「份额」两层视角。分布式训练必须在它外面补齐四处：**配额定份额、排队定次序、成组绑定定进退、抢占定让路**。
:::

## 单 Pod 视角缺作业与份额，四处补齐缺失层级

默认调度器的循环是逐个 Pod 找节点、打分、绑定。它不知道一个 Pod 属于哪个训练作业、团队还剩多少额度、同组兄弟能否齐备，只能让每个 Pod 各自成败。

多团队共享训练集群时，必须在单 Pod 之上补出四道层级机制：

```text
作业提交 → [1.配额] 团队额度够不够 / 能否向 cohort 借用
         → [2.排队] 额度满时按 LocalQueue / Queue 排次序
         → [3.成组绑定] 凑齐整组 Pod 才放行，防半组占卡死等
         → [4.抢占] 资源紧时按优先级或超额借用收回资源
```

原生能力与训练外挂的分工清晰：Kubernetes 原生 `ResourceQuota` 仅限命名空间总量，超限直接 HTTP 403 拒收且不等待；生产级队列配额、成组调度（gang scheduling）与作业级抢占主要由 **Kueue**、**Volcano** 或 `scheduler-plugins`（Coscheduling `PodGroup`）承担，上游原生 workload/gang 能力仍在 KEP 演进中。

## 四处各解一类问题，缺哪一道失效形态不同

四道补丁不能互相替代，各自的机制、代价与线上失效信号如下：

| 补齐处 | 核心机制与作用 | 代价与限制 | 线上失效信号 |
| --- | --- | --- | --- |
| **配额** | Kueue `ClusterQueue` 用 `nominalQuota` 定名义份额、`borrowingLimit` 管 `cohort` 借用 | 作业准入时判断；原生 `ResourceQuota` 超限直接 403 不排队 | Kueue 作业挂起且无 Pod；原生创建报 HTTP 403 |
| **排队** | Kueue `LocalQueue` 指向集群队列；Volcano `Queue` 对 `PodGroup` 做 FIFO 排序 | 只定先后，不增加任何物理资源 | 作业停留未准入，Pod 尚未创建 |
| **成组绑定** | Volcano `PodGroup` 用 `minMember` 定最小人数；Kueue 一次性预留全部 pod sets | 只管整组进退，不管具体落卡拓扑 | 凑不够人数，整组 Pod 全部停在 Pending |
| **抢占** | 默认调度器逐 Pod 驱逐（默认 30s 优雅终止，PDB 尽力遵守）；Kueue 按作业优先级或超额借用收回 | 被抢作业回队列重排，无检查点则丢训练进度 | 高优 Pod 找不到让路节点停 Pending；低优被驱逐重排 |

配额与排队都在作业准入前把关，没过关时连 Pod 都不会建；真正把 Pod 留在 Pending 状态的，是**成组绑定凑不齐人数**或**高优先级抢占找不到可让出节点**。

## 先列 Pending Pod 再看 Events，区分准入卡顿与资源不足

用两条只读命令现场定位作业究竟卡在四处中的哪一道：

```bash
kubectl get pods -n <命名空间> --field-selector=status.phase=Pending
kubectl describe pod <Pod名> -n <命名空间>
```

第一条列出命名空间内所有 Pending Pod，第二条查看目标 Pod 的 `Events` 段。按两条输出分流判读：

- **列表里一个目标作业的 Pod 都没有**：卡在**配额**或**排队**（作业被挂起或创建被 403 拒绝），转查作业对象与队列状态。
- **Pod 在 Pending 且 `Events` 出现 `FailedScheduling` + `Insufficient` 资源名**：说明资源不足；但 `Insufficient` 无法单独区分「整组凑不齐」还是「单纯缺卡」，需结合 `minMember` 与同组已绑定 Pod 数一并判断。

:::caution[三个最容易踩的调度误判]
- **以为队列排满会自动把 Pod 放进 Pending 慢慢等** → Kueue 下配额不足或排队靠后表现为作业挂起、根本不建 Pod；原生 `ResourceQuota` 则是直接 HTTP 403 拒绝。
- **看到 `Insufficient` 就断定集群一张空卡都没有** → 成组调度要求凑齐最小人数才绑定，集群有零散空卡但凑不够整组时，同样会报 `Insufficient`。
- **以为抢占完低优任务就万事大吉** → 默认调度器按单 Pod 驱逐，Kueue 按整作业收回；被抢作业若未存检查点，回队列重排后会直接丢失训练进度。
:::

**一句话复述。** 配额定份额，队列定次序，成组定进退，抢占定让路；默认调度器只看见一个 Pod，这四件事都要在它外面补上。

**自检：在启用 Kueue 的集群提交训练作业后，执行 `kubectl get pods --field-selector=status.phase=Pending` 看不到任何属于该作业的 Pod，最可能卡在四处中的哪两处？**

<details>
<summary>核对思路</summary>

最可能卡在「配额」或「排队」。Kueue 在作业准入阶段判断 `ClusterQueue` 份额与队列次序，未获准入时作业保持挂起，不会创建 Pod；只有进入调度阶段的成组绑定或抢占才会产生 Pending Pod。

</details>

下一站：[存储路径：从块设备到容器里的一个文件](/explain/cluster/storage-path/)——算力调度就位后，看训练数据与检查点怎样经卷供给、挂载与共享语义进容器。

**延伸阅读。**

- [Kueue 官方文档](https://kueue.sigs.k8s.io/docs/overview/)
- [Volcano 官方文档](https://volcano.sh/en/docs/)
