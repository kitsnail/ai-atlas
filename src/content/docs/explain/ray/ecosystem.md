---
title: 第 4 站 四个库：都架在 Core 上，抢同一批资源
description: Train、Tune、Serve、Data 都是 Core 上的一层约定，没有各自的运行时，共享 CPU 与对象存储内存，所以会互相争抢。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
Train、Tune、Serve、Data 与 RLlib 都架在 Ray Core 上，**没有独立运行时**，也没有脱离 Core 的独立模式。它们共用同一批 task、actor、CPU 与对象存储内存，同机混跑必然争抢资源。
:::

<figure class="atlas-figure">
  <img src="/diagrams/ray/ecosystem.svg" alt="Ray 生态图：上方四张并列卡分别是 Train、Tune、Serve、Data，各自向下连到底部的 Ray Core（task、actor、对象存储）；中间一条横带标注共享 CPU 与对象存储内存；Tune 与 Data 之间的橙色弧线标注占满 CPU 会挂起。" />
  <figcaption>图 1　看的是四个库各自连到同一个 Core，中间的共享带写明它们抢的是哪两种资源；橙色弧线标出最容易冲突的一对。</figcaption>
</figure>

## 四个库没有独立运行时，都是 Core 上的 task 与 actor 约定

Ray Core 只提供 task、actor 与对象存储，不感知训练、搜索、服务或数据切块。四个库在 Core 上各加一层约定，单机开发也会经 `ray.init()` 自动拉起本地单节点运行时：

```text
Train / Tune / Serve / Data（及 RLlib）
  → 编译为同一套 Ray Core 的 task 与 actor
  → 共享节点 CPU 令牌 + 共享内存对象存储
  → 一个库打满 CPU 或对象存储，同机另一个库立刻卡死或 OOM
```

| 库 | 作用与核心机制 | 代价与版本约束 | 线上失效信号 |
| --- | --- | --- | --- |
| **Train** | 管多机训练续跑，重建 worker group 后从最近 checkpoint 恢复 | Train V2 为 Ray 2.51 默认（V1 将在 3.0 移除）；默认 `max_failures=0` | 未显式开容错或未存 checkpoint，故障后只能重头跑 |
| **Tune** | 超参搜索，把一组试验作为 task 或 actor 并行调度与早停 | 与 Data 并用易抢光 CPU，文档建议预留空闲 CPU | Tune CPU 满载，同机 Ray Data 进度完全挂起 |
| **Serve** | 在线推理服务化，由 Controller、proxy、replica 三类 actor 协同 | 非完整 ML 平台；无 KubeRay 时集群挂掉无法自行恢复 | Controller 挂掉导致扩缩容暂停，恢复后历史指标丢失 |
| **Data** | executor 调度 task/actor，以 block 引用流式传输超内存数据 | 对象存储与 worker 用户函数内存共存；超大单行无法切分 | 对象存储挤占内存致 worker OOM 被杀，或大图令 block 失控 |

## Train 续跑看容错开关，Serve 高可用靠多节点代理与 KubeRay

Train V2 可恢复 worker、节点（含抢占）与 driver 失败，但默认 `max_failures=0` 不容错。复用同一 run name 会加载旧状态；`Trainer.restore` 与 `resume_from_checkpoint` 自 Ray 2.43 起已废弃。

Serve 由三类 actor 分工：Controller 管应用状态与扩缩容，proxy 接 HTTP 并转发，replica 持模型执行。模型组合调用可经 `DeploymentHandle` 直连目标 deployment，无需绕行入口 proxy。

现行 Serve 默认 `proxy_location="EveryNode"`，在 head 与每个含 replica 节点都跑 HTTP ProxyActor，消除 head 单点瓶颈；仅显式设 `proxy_location="HeadOnly"` 时才只跑 head。应用异常返回 500，replica 继续服务。

## 查 Serve 是否就位，直接看 head 里的三类 actor 状态

在 head Pod 里运行以下只读命令，不改变集群状态：

```bash
kubectl exec -it <head-pod名> -n <命名空间> -- ray summary actors
```

输出按 actor 类名与状态计数。看到 Serve 的 Controller、ProxyActor、Replica 相关类且状态为 `ALIVE`，说明已就位；列表为空或无相关类，则尚未启动 Serve。

:::caution[三个最容易踩的生态库误判]
- **以为四个库各有独立运行时** → 它们共享 Core 的 CPU 与对象存储，Tune 吃满 CPU 会直接把同机 Ray Data 挂死。
- **以为 Serve 是完整的 ML 平台或自带集群恢复** → 官方明确 Serve 只做在线服务；离开 KubeRay，Ray 集群失败后 Serve 无法自行恢复。
- **以为 Train V2 默认开启 worker 容错** → `max_failures` 默认为 `0`，不显式配置且不在训练函数里存取 checkpoint，故障后只能重来。
:::

**一句话复述。** Train 管多机训练续跑，Tune 管搜索并行，Serve 管在线入口，Data 管数据流动；四者皆为 Core 上的 task 与 actor 约定，共享 CPU 与对象存储内存。

**自检：同一套集群里 Tune 与 Data 同时开跑，Data 不动了，你先去查 Data 的代码，还是先查 Tune 占走了多少 CPU？**

<details>
<summary>核对思路</summary>

先查 Tune 占走了多少 CPU。两者没有独立运行时，共享同一批 CPU 令牌；Tune 把 CPU 占满会直接导致 Ray Data 挂起，需按 Data 文档建议为数据管线预留空闲 CPU。

</details>

下一站：[附录 三条路线与术语速查](/explain/ray/appendix/)——按问题跳站复盘调用、扩缩容与 CRD 选型（按顺序读可接着看[第 5 站 KubeRay](/explain/ray/kuberay/)）。

**延伸阅读。**

- [Ray Train 容错指南](https://docs.ray.io/en/latest/train/user-guides/fault-tolerance.html) —— 核对 `max_failures` 默认值、checkpoint 恢复与 run name 行为。
- [Ray Serve 架构](https://docs.ray.io/en/latest/serve/architecture.html) —— Controller、proxy、replica 分工，以及 KubeRay 与故障恢复的关系。
- [Ray Data 内部机制](https://docs.ray.io/en/latest/data/data-internals.html) —— block 引用传递、对象存储挤占内存与 Tune 并用时的 CPU 建议。
