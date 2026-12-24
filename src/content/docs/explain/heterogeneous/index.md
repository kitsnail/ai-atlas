---
title: 异构算力怎么读：一张地图，六个站
description: 异构算力的成本不在峰值，而在算子覆盖、卡间互联、框架适配三处回落；要比的是性能可移植性。
stage: seedling
sidebar:
  order: 0
---

一块加速卡标称的峰值，在你自己的模型上很少被兑现：那是满带宽、纯矩阵乘、不同步的理想值。真实作业里，代码要编译成这张卡的指令，计算图每段都要有它认识的算子，多卡时集合通信要跑满，驱动、编译器、框架还得落在同一版本窗口。任何一处断掉，有效算力就按那一处打折，与峰值无关。

折损分两类：底座是准入门禁——第 4 站框架接入或第 6 站版本窗口任意一处对不上，镜像直接装不起来或认不出卡；跑起来之后，编程模型、算子覆盖、卡间互联三道执行关卡的回落按乘法叠加，不是相加。

图 1 是六个站的位置。

<figure class="atlas-figure">
  <img src="/diagrams/heterogeneous/overview-map.svg" alt="异构算力六站地图：标称峰值是买不到的理想值，你的模型依次穿过编程模型、算子覆盖、卡间互联、框架后端、性能可移植性与版本窗口六道关卡，最终得到有效吞吐与生命周期" />
  <figcaption>图 1　从标称峰值到有效吞吐的六道关卡。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [编程模型与编译栈](/explain/heterogeneous/programming-model/) | 同一段代码在哪一层被翻译成卡上的指令 |
| 2 | [算子覆盖与回落](/explain/heterogeneous/operator-coverage/) | 缺一个算子退回 CPU，代价是两次搬运 |
| 3 | [卡间互联与多机扩展](/explain/heterogeneous/interconnect/) | 第二台机器从哪一步开始不再划算 |
| 4 | [框架后端适配](/explain/heterogeneous/framework-backends/) | 这个框架版本有没有这张卡的后端 |
| 5 | [性能可移植性的对比口径](/explain/heterogeneous/portability/) | 一个平台跑不动，整体口径记零 |
| 6 | [驱动/编译器/框架的版本窗口](/explain/heterogeneous/lifecycle/) | 先升谁，会把谁踢出窗口 |

按 1 到 6 读，约 30 分钟；做选型先读 5、6 站，带问题来走[附录的三条路线](/explain/heterogeneous/appendix/)。

先看算子能不能落在卡上，再看卡间能不能跑满，最后看这套软件栈还能活多久——峰值决定标价，这三处决定账单。
