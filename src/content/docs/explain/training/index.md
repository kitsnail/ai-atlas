---
title: AI 训练集群怎么读：一张地图，六个站
description: 训练集群只有四个矛盾——装不下、传不动、喂不上、跑不断。一张地图给出六个阅读站点和顺序。
stage: budding
sidebar:
  order: 0
---

一块 GPU 跑训练，卡住它的只有四个矛盾：**装不下**、**传不动**、**喂不上**、**跑不断**。

**每个 step 要把参数、梯度、优化器状态装进显存并每步同步，还要喂饱管线、连跑数周不出错**；其余技术都是这四个矛盾的解药，平台与调度给四者兜底。

图 1 是六个站的位置。

<figure class="atlas-figure">
  <img src="/diagrams/training/overview-map.svg" alt="AI 训练集群六站地图：从第 1 站一次 step 的钱花在哪出发，展开装不下、传不动、喂不上、跑不断四个矛盾到第 2 至 5 站，底部由第 6 站平台与调度兜底" />
  <figcaption>图 1　AI 训练集群的四个矛盾与六个站点。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [一次 step 的钱花在哪](/explain/training/cost-of-a-step/) | 前向 2N、反向 4N 合成 6N 与 16 字节/参数底账；为什么 MFU 40% 是常态 |
| 2 | [并行与显存](/explain/training/parallelism-and-memory/) | 7B 静态显存 112 GB 为何爆卡；DP/TP/PP/EP/ZeRO 各自切什么与代价 |
| 3 | [通信与拓扑](/explain/training/communication-and-topology/) | 四种集合通信原语何时触发；NVLink 450 GB/s 与 IB 50 GB/s 的数量级鸿沟 |
| 4 | [数据与存储](/explain/training/data-and-storage/) | 四段数据管线怎么查；GPU 锯齿指纹为何指向硬件全绿却喂不上 |
| 5 | [稳定性与容错](/explain/training/fault-tolerance/) | 千卡 MTBF 算术为何必然频繁坏卡；三类故障怎么分与 √(2CM) 最优存盘周期 |
| 6 | [平台与调度](/explain/training/platform-and-scheduling/) | 基础设施/调度器/作业三层可观测，逐层定位排不上、起不来、跑不满 |

延伸专题（按需深入）：

| 专题 | 读完能说清 |
| --- | --- |
| [成组调度与队列](/explain/training/gang-scheduling-and-queues/) | 同起同落如何避免碎片死锁，队列准入怎么排 |
| [配额与抢占](/explain/training/quota-and-preemption/) | 多租户配额怎么分，高优作业如何触发抢占与重排 |

按顺序读约 30–40 分钟。带着具体问题来，直接走[附录的三条路线](/explain/training/appendix/)——从零起多机（路线 A）、排查跑不满（路线 B）、定位老是挂（路线 C）。

推理集群那张地图见 [AI 推理集群怎么读](/explain/inference/)——同一块 GPU，两种读法。
