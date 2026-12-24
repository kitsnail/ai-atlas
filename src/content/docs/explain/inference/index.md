---
title: AI 推理集群怎么读：一张地图，六个站
description: 推理集群只有三个矛盾——装不下、喂不饱、等不起。一张地图给出六个阅读站点和顺序。
stage: budding
sidebar:
  order: 0
---

一块 GPU 跑推理，卡住它的只有三道物理墙：**装不下（显存容量）**、**喂不饱（显存带宽）**、**等不起（串行步数与排队时延）**。

**权重是静态只读的底账，KV 缓存才是推理集群里随并发流动的血液**；后面所有批处理、调度、并行与 Kubernetes 平台能力，都是给这三道墙兜底。

图 1 是六个站的位置，全篇沿 8B → 70B → 671B 阶梯算例，从单卡一路推到跨机集群。

<figure class="atlas-figure">
  <img src="/diagrams/inference/overview-map.svg" alt="AI 推理集群三个矛盾与六个站的阅读地图" />
  <figcaption>图 1　三个矛盾与六个站的位置，编号即推荐阅读顺序。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [三个矛盾的物理来源](/explain/inference/three-constraints/) | 预填充撞算力平顶、解码卡在带宽斜坡（H100 稠密拐点约 148 vs 单步解码 1） |
| 2 | [显存预算](/explain/inference/memory-budget/) | 权重与 CUDA Graph 只扣一次，可用 KV 池除以单请求 KV 就是并发上限 |
| 3 | [带宽与批处理](/explain/inference/bandwidth-and-batching/) | 批大小 B 把算术强度从 1 推向 B，工程上只追延迟红线内的有效吞吐（Goodput） |
| 4 | [调度与延迟](/explain/inference/scheduling-and-latency/) | 拆开 TTFT、TPOT 与 ITL p99，化解长预填充对同卡解码的插队阻塞 |
| 5 | [并行与互联](/explain/inference/parallelism-and-interconnect/) | 装得下先扩 DP 副本；破单卡机内 NVLink 切 TP，破单机按稠密或 MoE 分走 PP 与 EP |
| 6 | [平台与运维](/explain/inference/platform-and-operations/) | 五层逐层取证，闯过整组准入、百 GB 权重冷启动与流式优雅排空三道关 |

按顺序读约 20–30 分钟。带着具体问题来，直接走[附录的三条路线](/explain/inference/appendix/)——部署测算、排查变慢、方案选型，不必从头读。

同一块 GPU 还有另外两本账：底层硬件细节见 [GPU 硬件怎么读](/explain/gpu/)（SM、HBM、NVLink、MIG），反向传播与千卡长稳见 [AI 训练集群怎么读](/explain/training/)。
