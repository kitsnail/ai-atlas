---
title: AI 训练集群怎么读：一张地图，六个站
description: 训练集群只有四个矛盾——装不下、传不动、喂不上、跑不断。一张地图给出六个阅读站点和顺序。
stage: seedling
sidebar:
  order: 0
---

一块 GPU 跑训练，只有四件事会卡住它：装不下、传不动、喂不上、跑不断。

训练和推理用的是同一块 GPU，账本却完全不同：一次 step 要把参数、梯度、优化器状态三份状态装进显存，把它们切到几千张卡上并且每步同步一遍，还要让数据管线喂得饱——而这一切要连续几周不出错。其余技术都是这四个矛盾的解药；平台与调度给四者兜底，不是另一套知识。

图 1 是六个站的位置。

<figure class="atlas-figure">
  <img src="/diagrams/training/overview-map.svg" alt="AI 训练集群六站地图：从第 1 站一次 step 的钱花在哪出发，展开装不下、传不动、喂不上、跑不断四个矛盾到第 2 至 5 站，底部由第 6 站平台与调度兜底" />
  <figcaption>图 1　AI 训练集群的四个矛盾与六个站点。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [一次 step 的钱花在哪](/explain/training/cost-of-a-step/) | 6ND 从哪来；为什么训练是算力受限、MFU 40% 是常态 |
| 2 | [并行与显存](/explain/training/parallelism-and-memory/) | 四个并行维度各自切什么、代价是什么；7B 为什么单卡装不下 |
| 3 | [通信与拓扑](/explain/training/communication-and-topology/) | 四种集合通信谁在什么时候用；机内机间差一个数量级 |
| 4 | [数据与存储](/explain/training/data-and-storage/) | GPU 空转而硬件全绿，先查哪一段 |
| 5 | [稳定性与容错](/explain/training/fault-tolerance/) | 千卡跑三周必然坏几次；三类故障怎么区分 |
| 6 | [平台与调度](/explain/training/platform-and-scheduling/) | 作业为什么排不上、起不来、起来了跑不满 |

延伸专题（按需深入）：

| 专题 | 读完能说清 |
| --- | --- |
| [成组调度与队列](/explain/training/gang-scheduling-and-queues/) | 同起同落怎么避免死锁，队列准入怎么排 |
| [配额与抢占](/explain/training/quota-and-preemption/) | 多租户配额怎么分，高优作业怎么抢占 |

按顺序读，30–40 分钟。从零跑起一个多机作业，走[附录路线 A](/explain/training/appendix/)；只关心「作业跑不满」直接走路线 B，只关心「作业老是挂」走路线 C。推理集群那张地图见 [AI 推理集群怎么读](/explain/inference/)——同一块 GPU，两种读法。
