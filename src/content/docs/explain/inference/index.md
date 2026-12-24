---
title: AI 推理集群怎么读：一张地图，六个站
description: 推理集群只有三个矛盾——装不下、喂不饱、等不起。一张地图给出六个阅读站点和顺序。
stage: seedling
sidebar:
  order: 0
---

一块 GPU 跑推理，只有三件事会卡住它：显存放不下、带宽喂不饱、时延等不起。其余所有技术都是这三个矛盾的解药；Kubernetes、调度、网关、扩容是给三者兜底，不是另一套知识。

图 1 是六个站的位置。

<figure class="atlas-figure">
  <img src="/diagrams/inference/overview-map.svg" alt="AI 推理集群三个矛盾与六个站的阅读地图" />
  <figcaption>图 1　三个矛盾与六个站的位置，编号即推荐阅读顺序。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [三个矛盾的物理来源](/explain/inference/three-constraints/) | 解码时 GPU 大部分时间在等内存，不是在算 |
| 2 | [显存预算](/explain/inference/memory-budget/) | 给定模型和上下文，并发上限是一道除法题 |
| 3 | [带宽与批处理](/explain/inference/bandwidth-and-batching/) | 批越大每 token 越便宜，每个人的等待也越久 |
| 4 | [调度与延迟](/explain/inference/scheduling-and-latency/) | TTFT 和 TPOT 是被不同东西拖慢的两个数 |
| 5 | [并行与互联](/explain/inference/parallelism-and-interconnect/) | 机内切模型靠 NVLink，跨机切模型代价高一个数量级 |
| 6 | [平台与运维](/explain/inference/platform-and-operations/) | 每一层都会坏，GPU 利用率高不等于健康 |

按顺序读，20–30 分钟。带着具体问题来，直接走[附录的三条路线](/explain/inference/appendix/)——部署一个模型、排查变慢、做选型，不必从头读。

同一块 GPU 的另一种读法见 [AI 训练集群怎么读](/explain/training/)：训练要算前向 + 反向 + 更新，账本从「权重 + KV」换成「参数 + 梯度 + 优化器状态 + 激活」。
