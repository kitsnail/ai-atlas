---
title: 第 5 站 集合通信路径
description: NCCL 先探测拓扑，再按拓扑和消息大小挑算法、协议与通道数；选错了不报错，只是慢。
stage: seedling
sidebar:
  order: 5
---

**你在哪。** 上一站说队列满了会逐跳反压。这一站换一个视角：同样一批字节，集合通信库怎么决定走哪条路、开几条通道、用哪种协议。NVIDIA 集合通信库（NVIDIA Collective Communications Library，NCCL）的流程是三步：发现拓扑，按拓扑和消息大小选算法与协议，再按通道数把消息切开发出去。它默认不写死任何一项，所以「为什么慢」往往要从它看见的拓扑开始查。

**先看它怎么认识机器。** NCCL 不看配置，它去问系统：哪两张卡之间有 NVLink，哪张卡挂在哪块网卡和哪个非统一内存访问（Non-Uniform Memory Access，NUMA）节点下，容器里这些设备可见不可见。它得到的是一张图，之后所有选择都从这张图推出来。所以容器里看不到 NVLink、网卡亲和没配对、NUMA 绑错，它不会报错，只会照着一张错的图挑出一条绕路的环。这张图可以直接看：`NCCL_DEBUG_SUBSYS` 里的 GRAPH 子系统就是拓扑发现与图搜索，`NCCL_TOPO_DUMP_FILE` 能把图导出来。

**三件必须记住的事。** 一是算法按消息大小和拓扑挑，默认不写死：`NCCL_ALGO` 不设时由 NCCL 自动选。环状（Ring）每进程走 2(N−1) 步、每步搬 S/N，总量是 2S(N−1)/N；N=8 时是 1.75S，N 大时逼近 2S。树状（Tree）的步数是 log N 量级，小消息时延迟占主导，树更划算；消息大到带宽说了算，才换回环。二是协议也分级：低延迟协议（Low Latency，LL）、LL128、Simple，按消息大小自动切；同一条环上换协议，延迟差一个档，而这一项在日志里并不显眼。三是通道数决定并行度：一条环就是一个通道，消息切成若干块在多个通道上并行，日志里的 `Channel 00/16` 是「第几个、共几个」。通道少，环就少，带宽用不满；通道多，每块更小，启动开销占比上升。

**看它选了哪条路。**

```bash
NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH,NET ./all_reduce_perf -b 8 -e 8G -f 2 -g 8
```

会打出每个通道的 rank 顺序，形如 `Channel 00/08 : 0 1 2 3 4 5 6 7`，以及每一跳的承载方式：`via P2P/IPC` 或 `via P2P/Direct` 表示机内直连，`via NET/IB/...` 表示走了网卡。判读三件事：通道顺序是否和物理的轨位排布一致；本该机内的那几跳有没有掉到 NET 上；通道数是不是明显偏少。这条命令会打满链路，只在实验机上敲。

**代价与征兆。** 自动选择省掉调参，代价是拓扑一错全错；写死 `NCCL_ALGO` 换来可重复，代价是调优责任挪到自己身上，换一批节点或换一代网卡就失效。征兆都很安静：日志里走网络而不是点对点（Peer-to-Peer，P2P）直连、通道数偏少、同一规模作业换节点慢一截、实测总线带宽（bus bandwidth，busbw）比线速低一截。带宽要用 busbw 而不是算法带宽（algorithm bandwidth，algbw）：对 AllReduce 而言 `busbw = algbw × 2(N−1)/N`（8 卡时乘 1.75；AllGather / ReduceScatter 系数为 `(N−1)/N`）；拿 algbw 当线速对照，会误判链路没问题。

**容易走错的地方。** 把 NCCL 当黑盒，从不看 INFO 日志和拓扑导出。用 algbw 对比网卡线速。为「稳定」写死算法和协议，之后换拓扑不回头验。把通道数当成越多越好：通道多到每块小得只剩启动开销，吞吐反而降。

**一句话检验：这次 AllReduce 哪几跳走了网卡、开了几个通道、为什么选这个算法？** 一句话复述：NCCL 先探测拓扑，再按拓扑和消息大小选环或树、选协议、定通道数；它只按自己看见的图选，选错了不报错，只是慢。下一站：平均带宽正常而 step 变慢时，怎么把范围收到那一根线。

**延伸阅读。**

- [NCCL 用户指南·环境变量](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html) —— `NCCL_ALGO`、`NCCL_PROTO`、`NCCL_DEBUG_SUBSYS`、`NCCL_TOPO_DUMP_FILE` 的一手语义；调算法或看拓扑时读这四节。
- [nccl-tests](https://github.com/NVIDIA/nccl-tests) —— busbw 与 algbw 的定义和跑法；怀疑通信是瓶颈、要拿实测对照理论时读。
- [通信与拓扑](/explain/training/communication-and-topology/) —— 四种集合通信各要传多少字节；先算清账，再来这一站选路。
