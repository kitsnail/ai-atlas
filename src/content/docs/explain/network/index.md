---
title: AI 网络怎么读：一张地图，六个站
description: 瓶颈不在平均带宽，在所有卡同一毫秒说话造成的拥塞与尾延迟。六个站从流量形状查到误码，讲清网卡之间的路为什么走不通。
stage: seedling
sidebar:
  order: 0
---

AI 网络的敌人不是平均带宽，是「所有卡在同一毫秒说话」造成的拥塞与尾延迟：带宽买得到，尾延迟买不到。这条线接在 [Pod 怎么拿到网卡](/explain/infra/what-is-cni/) 之后：explain/infra 讲容器网络接口（Container Network Interface，CNI）与单根 I/O 虚拟化（Single Root I/O Virtualization，SR-IOV）怎么把网卡交给容器，回答「网卡有没有」；这里从网卡已经拿到讲起，讲两块网卡之间的路为什么走不通。

训练是同步的：每个 step 的 AllReduce 让几千张卡对齐到同一个时间窗，它们在同一瞬间朝同一个目的地发；交换机端口只有按微秒计的缓冲，队列一满就丢包或反压，重传再把代价摊到整组卡上。平均值因此不能作数——决定 step 时长的是最堵的那一毫秒，也就是 p99。

训练那页第 3 站算的是要传多少字节（[通信与拓扑](/explain/training/communication-and-topology/)），这一页讲同样这些字节为什么堵在路上。

图 1 是六个站的位置。

```text
  根：一个 step，所有 GPU 在同一毫秒发送
   |
   v
[1] 流量形状     incast / AllReduce / AllGather / AllToAll
   |
   v
[2] 协议         IB / RoCEv2 / 普通以太
   |
   v
[3] 拓扑         fat-tree / rail / N:1 收敛比
   |
   v
[4] 拥塞         PFC / ECN / DCQCN / PFC 反压
   |
   v
[5] 集合通信路径  NCCL：发现拓扑 -> 选 ring 或 tree
   |
   v
[6] 排障         误码 / link flap / CRC / perftest
```

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [流量形状](/explain/network/traffic-shape/) | 一次 step 里谁在同一毫秒向谁发；incast（多打一）为什么专打一个端口 |
| 2 | [协议](/explain/network/protocols/) | IB、RoCEv2、以太各把「不丢包」放在哪一层 |
| 3 | [拓扑](/explain/network/topology/) | 收敛比怎么折成跨 pod 带宽；rail 省掉哪一跳 |
| 4 | [拥塞](/explain/network/congestion/) | PFC 反压怎么传染成停摆；ECN 与 DCQCN 何时刹车 |
| 5 | [集合通信路径](/explain/network/collective-path/) | NCCL 怎么发现拓扑、按什么挑 ring 或 tree |
| 6 | [排障](/explain/network/troubleshooting/) | 平均带宽正常而 step 变慢，先查误码还是先查拥塞 |

按顺序读，30 分钟左右；带问题来，走[附录的三条路线](/explain/network/appendix/)。只关心「作业跑不满」从第 4 站进，只关心「突然掉速或报错」从第 6 站进，要选 IB 还是 RoCE 就把第 2、3 站连起来读。合上页面能背的一句：流量形状决定谁在同一毫秒发言，协议与拓扑决定在哪里排队，拥塞控制决定谁先刹，NCCL 按拓扑选路，最后一站用计数器找出那根坏链路——带宽买得到，尾延迟买不到。
