---
title: AI 网络怎么读：一张地图，六个站
description: 瓶颈不在平均带宽，在所有卡同一毫秒说话造成的拥塞与尾延迟。六个站从流量形状查到误码，讲清网卡之间的路为什么走不通。
stage: budding
sidebar:
  order: 0
---

AI 网络的敌人不是平均带宽，而是「所有卡同一毫秒说话」造成的拥塞与尾延迟：带宽买得到，尾延迟买不到。本线接在 [Pod 怎么拿到网卡](/explain/infra/what-is-cni/)（CNI 与 SR-IOV 解决「有没有网卡」）之后，专讲两块网卡之间的路为何走不通。

训练同步让几千张卡在每个 step 的 AllReduce 里同一瞬间打向同一端口。交换机微秒级缓冲一旦打满就会丢包或反压，重传代价摊到整组，因此决定 step 时长的是最堵那一毫秒（p99），而非平均值。

训练系列第 3 站算的是要传多少字节（[通信与拓扑](/explain/training/communication-and-topology/)），本系列讲同样这些字节为何堵在路上。

<figure class="atlas-figure">
  <img src="/diagrams/network/overview-map.svg" alt="AI 网络六站地图：从所有 GPU 在同一毫秒发送的根因出发，顺次串联流量形状、协议、拓扑、拥塞、集合通信路径与排障六个站。" />
  <figcaption>图 1　AI 网络六个站：从同一毫秒发送到排障的主线位置。</figcaption>
</figure>

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [流量形状](/explain/network/traffic-shape/) | 一次 step 里谁在同一毫秒向谁发；incast（多打一）为什么专打一个端口 |
| 2 | [协议](/explain/network/protocols/) | IB、RoCEv2、以太各把「不丢包」放在哪一层 |
| 3 | [拓扑](/explain/network/topology/) | 收敛比怎么折成跨 pod 带宽；rail 省掉哪一跳 |
| 4 | [拥塞](/explain/network/congestion/) | PFC 反压怎么传染成停摆；ECN 与 DCQCN 何时刹车 |
| 5 | [集合通信路径](/explain/network/collective-path/) | NCCL 怎么发现拓扑、按什么挑 ring 或 tree |
| 6 | [排障](/explain/network/troubleshooting/) | 平均带宽正常而 step 变慢，先查误码还是先查拥塞 |

**延伸专题**：横向对比不同 CNI / Pod 网络基准数字，看[专题：Pod 网络性能基准怎么比才不失真](/explain/network/pod-network-performance/)。

按顺序读约 30 分钟；带问题来走[附录三条路线](/explain/network/appendix/)：跑不满进第 4 站，掉速报错进第 6 站，选 IB 或 RoCE 连读第 2、3 站。

合上页面记住一句：流量形状定谁同毫秒发，协议与拓扑定在哪排队，拥塞控制定谁先刹，NCCL 按图选路，末站靠计数揪坏线——带宽买得到，尾延迟买不到。
