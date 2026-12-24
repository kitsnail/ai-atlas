---
title: 集群地图怎么读：一块卡到能算，要过几道缺口
description: 训练集群里，GPU 与配套网卡从插上到 Pod 能算，要依次跨过若干道缺口；每道缺口归不同组件管，断在哪一道决定症状。
sidebar:
  order: 0
---

这个领域回答一个问题：一块训练用的 GPU，从插在机箱里到 Pod 里能算，中间断在哪里、由谁来补。它不讲单个组件怎么工作，只立缺口的顺序，具体机制留给后续页面。

<figure class="atlas-figure"><img src="/diagrams/cluster/overview-map.svg" alt="一块 GPU 从机箱到 Pod 能算的五关总览图" /><figcaption>图 1　集群缺口链与五篇正文的位置关系。</figcaption></figure>

| 页 | 读完能说清 |
| --- | --- |
| [缺口链全貌](/explain/cluster/what-is-the-gap-chain/) | 一块 GPU 到 Pod 能算要过七道缺口，最先没通的那一道决定了卡在哪、长什么症状 |
| [加速器怎样从节点走到 Pod](/explain/cluster/accelerator-access/) | 设备要经过发现、报数、分配、放进容器四步，前两步决定集群看得见几块，后两步决定容器用得上哪一块 |
| [调度器为什么要为训练任务补四处](/explain/cluster/scheduling-gaps/) | 默认调度器按单个 Pod 找节点，成组训练要在配额、排队、成组绑定、抢占四处各补一道 |
| [存储路径：从块设备到容器里的一个文件](/explain/cluster/storage-path/) | 容器里的文件要过卷供给、挂载、共享语义三道，各定一件事，决定快慢与谁能同时读 |
| [可靠性闭环：坏卡和掉线的节点](/explain/cluster/reliability-loop/) | 发现、摘除、恢复三段各归不同机制，越靠近硬件证据越足，越靠近调度决定权越大 |
| [附录：三条路线与术语速查](/explain/cluster/appendix/) | 按症状选排障路线，附集群领域高频术语速查 |
