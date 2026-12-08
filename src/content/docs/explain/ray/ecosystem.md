---
title: 第 4 站 四个库：都架在 Core 上，抢同一批资源
description: Train、Tune、Serve、Data 都是 Core 上的一层约定，没有各自的运行时，共享 CPU 与对象存储内存，所以会互相争抢。
stage: seedling
sidebar:
  order: 4
---

**你在哪。** 上一站把 Ray Core 讲成 task、actor 和对象存储三样东西。这一站回答随之而来的问题：Core 之上为什么还要四个库，而它们又为什么会抢资源。

<figure class="atlas-figure">
  <img src="/diagrams/ray/ecosystem.svg" alt="Ray 生态图：上方四张并列卡分别是 Train、Tune、Serve、Data，各自向下连到底部的 Ray Core（task、actor、对象存储）；中间一条横带标注共享 CPU 与对象存储内存；Tune 与 Data 之间的橙色弧线标注占满 CPU 会挂起。" />
  <figcaption>图 1　看的是四个库各自连到同一个 Core，中间的共享带写明它们抢的是哪两种资源；橙色弧线标出最容易冲突的一对。</figcaption>
</figure>

Core 只提供任务、actor 和对象，不知道什么叫一次训练、一个模型服务。训练要知道哪份 checkpoint 能接着用，搜索要知道哪些试验该停，服务要知道请求从哪里进，数据要知道怎么切块。这些都不属于 Core 的语义，于是每个库在 Core 之上补一层约定。四个库没有各自的运行时，它们都用 task 与 actor 调度，结果放进同一个对象存储，因此共享的是同一批资源。

**三件必须记住的事。** 一是 Train 管多机训练能否重来。截至文档当前版本，Train V2 是 Ray 2.51 的默认版本，V1 将在 Ray 3.0 移除。V2 能恢复 worker 进程失败、节点失败（含抢占）和 driver 失败，办法是关停全部 worker、重建 worker group，再从最近一次上报的 checkpoint 继续。但容错有一个开关：worker 容错的默认值是 `max_failures=0`（允许的 worker 失败次数上限，0 即不容错），不显式打开就没有恢复。训练函数里若没有存取 checkpoint 的逻辑，重启后只能从零开始。复用同一个 run name 时，系统会加载旧 run 的状态，而不是全新开始。截至文档当前版本，`Trainer.restore` 与 `resume_from_checkpoint` 自 Ray 2.43 起已废弃，旧教程要换掉。

二是 Tune 与 Serve。Tune 做超参搜索，把一组试验当作一批 task 或 actor 并行地跑，搜索和调度决定哪些试验继续、哪些提前停。Serve 做在线推理 API 的服务化，由三类 actor 组成：Controller 管应用状态与扩缩容，proxy 接收 HTTP 请求并转发，replica 持有模型并执行调用。截至文档当前版本，默认只有一个 HTTP proxy，运行在 head 节点上，入口因此是单点。模型组合调用可以经由 DeploymentHandle（直接调用另一个 deployment 的句柄，不经过入口 proxy）直达目标。

三是 Data 管数据怎么流过集群。executor 调度 task 与 actor，数据以 block 为单位，传递的是 block 的引用，所以超过集群内存的数据集也能流式处理。典型症状是内存不足（Out Of Memory，OOM）：对象存储占用过高会挤占 worker 执行用户函数的内存，导致 worker 被杀；超大的单行（如大图）无法再切分，block 的大小也就失去控制。

要看 Serve 是否已在集群里就位，可以在 head Pod 里敲下面这条只读命令，它不改变集群状态：

```bash
kubectl exec -it <head-pod> -- ray summary actors
```

输出按 actor 类名和状态计数。看到 Serve 的 Controller、proxy、replica 相关的 actor 类，说明 Serve 已经起来；找不到，就说明这个集群里还没有 Serve 在跑。

**代价与征兆。** 共享资源的代价出现在同机的两个库之间。Tune 与 Data 并用时，如果 Tune 把 CPU 占满，Ray Data 会挂起，Data 文档因此建议留出空闲 CPU。征兆是 Data 不再推进，而 Tune 那边 CPU 仍然满载。Serve 的故障也依赖下面的 Core：应用异常返回 500，replica 继续服务；Controller 挂掉时自动扩缩容暂停，恢复后之前收集的指标丢失。不借助 KubeRay（Ray 官方的 Kubernetes operator，负责在 Kubernetes 上管理 Ray 集群）时，Ray 集群一旦失败，Serve 无法自行恢复。

**容易走错的地方。** 一是以为 Serve 是完整的 ML 平台。Serve 页面明确称它不是完整的 ML Platform，它负责在线服务，不负责其他环节。二是以为四个库各有自己的运行时。它们跑在同一批 task 与 actor 上，一个库把 CPU 占满，另一个库就跟着停。

**一句话检验：** 同一套集群里 Tune 与 Data 同时开跑，Data 不动了，你先去查 Data 的代码，还是先查 Tune 占走了多少 CPU？

**一个边界：能不能脱离集群。** 哪些库能脱离集群单独使用，文档未明确说明。Data 页面写同一份代码可以在一台机器或几百个节点上运行，Serve 页面说能跑在笔记本、Kubernetes 或云上，两处都没有明说无集群模式。

**一句话复述：** Train 管多机训练能否续跑，Tune 管搜索的并行，Serve 管在线入口，Data 管数据的流动；四者都是 Core 上的 task 与 actor 约定，共享 CPU 与对象存储内存，所以抢的是同一批资源。

**延伸阅读。**

- [Ray Train 容错指南](https://docs.ray.io/en/latest/train/user-guides/fault-tolerance.html) —— 核对 `max_failures` 默认值、checkpoint 恢复与 run name 的行为。
- [Ray Serve 架构](https://docs.ray.io/en/latest/serve/architecture.html) —— Controller、proxy、replica 的分工，以及 KubeRay 与故障恢复的关系。
- [Ray Data 内部机制](https://docs.ray.io/en/latest/data/data-internals.html) —— block 引用传递、对象存储挤占内存与 Tune 并用时的 CPU 建议。
