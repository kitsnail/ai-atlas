---
title: 第 6 站 平台与调度
description: 作业排不上、起不来、跑不满是三件事；三层可观测缺一层，就总有一类故障看不见。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
作业排不上、起不来、跑不满是三件事。三层可观测缺一层就盲，排查须按**作业层发现现象 → 节点层定位坏件 → 集群层解释排不上**逐层取证。
:::

<figure class="atlas-figure">
  <img src="/diagrams/training/observability-and-waits.svg" alt="三层可观测与三种等待的证据对应：作业层、节点层、集群层分别指向排不上、起不来、跑不满的排障证据。" />
  <figcaption>图 1　三层可观测与三种等待各自的证据。</figcaption>
</figure>

## 三层可观测按证据落点切分，缺一层就盲

排查顺序固定：作业层发现现象，节点层定位坏件，集群层解释排不上。

| 层 | 管什么与看哪里 | 指向哪类问题 | 漏看后果 |
| --- | --- | --- | --- |
| **作业层** | 框架日志：排队、启动耗时、step time、goodput（有效训练占墙钟比） | 跑慢、跑不满 | 误把空转当进度 |
| **节点层** | 硬件错误：XID（驱动错误码）、ECC（显存纠错计数） | 起不来、慢节点 | 不在作业日志里，坏卡全靠猜 |
| **集群层** | 调度器与队列：配额、准入、卡碎片 | 排不上、Pending | 分不清缺额、排队或碎片 |

## 排不上先查 Kueue 队列，再分配额还是排队

排不上先看队列侧，别在 Pod 上猜：

```bash
kubectl get workloads.kueue.x-k8s.io -A
```

结果列出作业名、`QUEUE` 和 `ADMITTED`。`ADMITTED=False` 只表未准入，原因再 describe 一层：

```bash
kubectl describe workloads.kueue.x-k8s.io <作业名> -n <命名空间>
```

`Events` 报 `insufficient quota` 时分两种 Pending：前有占额作业在跑，等其结束自进；前无更早作业，即配额小于需求，须人工扩容。

## 调度机制与慢节点排查各换收益，也各有代价

- **[成组调度与队列](/explain/training/gang-scheduling-and-queues/)（gang scheduling）**：64 卡同起同落，避开仅剩 60 卡时占卡等 4 卡的半组死锁；只管原子性，不管落点与配额。
- **拓扑感知调度**：按 leaf（叶子交换机）与 rail（同号网卡平面）分区，同区一跳；跨 spine 多一跳且带宽摊薄。
- **同步组慢节点**：同步数据并行每 step 等全组 all-reduce，最慢卡拖慢全组，凭 step time 拖尾定位后回节点层查 XID 与 ECC。

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **成组调度（gang scheduling）** | 同起同落，防半组死锁 | 大作业久等、小作业被饿 | 有空卡却长期 Pending |
| **[配额与抢占](/explain/training/quota-and-preemption/)** | 多租户隔离 | 被抢占后进度重来 | 频繁驱逐、goodput 骤降 |
| **拓扑感知调度** | 稳住同 leaf/rail 带宽 | 约束变紧、碎片增多 | 散卡凑不出 rail 整组，利用率低 |
| **同步组慢节点排查** | 揪出拖慢 all-reduce 坏卡 | 需跨层联动日志与硬件 | step time 拖尾抖动、余卡空等 |

:::caution[四个容易踩的平台与调度误判]
- **Pod `Running` = 作业已在跑** → 容器起到首个 step 间还有拉镜像、加载权重、建通信组。
- **只看 GPU 利用率判断健康** → 高可能是排队，低可能是碎片。
- **成组调度能解决所有等待** → 它只管原子性，不解决配额与拓扑。
- **不采集 XID 与 ECC** → 节点层硬件故障不在作业日志里，只能靠猜。
:::

**一句话复述。** 作业层看进度，节点层看坏件，集群层看位置；排不上查队列，起不来查事件，跑不满查分布。

**自检：64 卡作业 Pending 两小时，五分钟内怎么区分是配额、碎片还是拓扑约束？**

<details>
<summary>核对思路</summary>

看准入与调度事件：配额不足在 workload 事件报 `insufficient quota`；碎片是有空卡却凑不出连续整组；拓扑约束在调度器事件指明未满足的约束。三者均 Pending，证据不同。

</details>

六站到这里全部走完：回到 [AI 训练集群阅读地图](/explain/training/) 俯瞰全局，或直接查 [附录三条路线与术语速查](/explain/training/appendix/)。

**延伸阅读。**

- [Kueue 概念文档](https://kueue.sigs.k8s.io/docs/) —— 队列、配额、准入的先后顺序；配多租户队列前读。
- [Kueue 拓扑感知调度](https://kueue.sigs.k8s.io/docs/concepts/topology_aware_scheduling/) —— 拓扑约束怎么表达、代价是什么；作业明明有空卡却排不进时读。
- [JobSet](https://jobset.sigs.k8s.io/) —— 多机作业的最小抽象；多机作业起不来时读。
