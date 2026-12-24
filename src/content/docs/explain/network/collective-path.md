---
title: 第 5 站 集合通信路径
description: NCCL 先探测拓扑，再按拓扑和消息大小挑算法、协议与通道数；选错了不报错，只是慢。
stage: budding
sidebar:
  order: 5
---

:::note[核心结论]
NVIDIA 集合通信库（NCCL）按「探测拓扑 → 选算法与协议 → 按通道切分并行」三步选路。它默认不写死任何一项，只按自己看见的图决策；**拓扑看错了不会报错，只会静默选出绕路或少通道的低速路径。**
:::

## NCCL 先探测拓扑再建图，容器看不全设备就会选出绕路环

上一站讲拥塞反压；这一站换视角，看集合通信库如何为同一批字节选路。NCCL 不看静态配置，而是启动时向系统询问硬件连接关系：哪两张卡有 NVLink、卡挂在哪块网卡和哪个非统一内存访问（NUMA）节点下，以及容器内设备是否可见。

NCCL 据此生成拓扑图，后续算法、协议与通道全从这张图推导。若容器漏挂 NVLink、网卡亲和错位或 NUMA 绑错，它不会中断，只会顺着错图拼出绕路的环。

排障时，用 `NCCL_DEBUG_SUBSYS` 中的 `GRAPH` 子系统查看拓扑发现与图搜索，或设 `NCCL_TOPO_DUMP_FILE` 将 NCCL 眼中的拓扑图直接导出核对。

## 算法、协议与通道数各管一档开销，选型与写死各有代价

环状（Ring）与树状（Tree）按消息规模切换，总线带宽（busbw）与算法带宽（algbw）的换算也随规模变化：

```text
Ring 通信量 = 2S(N−1)/N  （每进程 2(N−1) 步，每步 S/N；N=8 时 1.75S，大 N 逼近 2S）
Tree 步数   = O(log N)   （小消息延迟主导时更划算，大消息带宽主导再切回 Ring）
AllReduce   : busbw = algbw × 2(N−1)/N  （8 卡乘 1.75）
AllGather / ReduceScatter : busbw = algbw × (N−1)/N
```

协议按消息大小自动在低延迟协议（LL）、LL128 与 Simple 间切换，同环换协议延迟差一档，且在日志中不显眼。通道（Channel）决定并行度，一条环即一个通道，日志 `Channel 00/16` 表示「第几个、共几个」。

| 机制 / 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **自动选路（默认）** | 按实时拓扑与消息大小自适应 | 拓扑探测出错会连带全选错 | 同规模换节点后 busbw 掉一截 |
| **写死 `NCCL_ALGO`** | 锁定环或树，行为可复现 | 换节点或换代网卡后即失效 | 升级集群后吞吐反不如默认 |
| **协议分级（LL / LL128 / Simple）** | 平衡小消息延迟与大消息带宽 | 切换点隐蔽，错配难察觉 | 小包延迟突增但带宽测速正常 |
| **多通道并行** | 切块填满多条环，吃满线速 | 通道过多切块太碎，启动开销上升 | 通道数明显偏少，或调高后吞吐反降 |

## 抓一次 INFO 日志核对三件事，用 busbw 而不是 algbw 对照线速

在实验机运行 `nccl-tests` 并打开初始化、拓扑与网络日志（该命令会打满链路，勿在生产作业卡上直接跑）：

```bash
NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH,NET ./all_reduce_perf -b 8 -e 8G -f 2 -g 8
```

日志会打印每条通道的 rank 顺序（形如 `Channel 00/08 : 0 1 2 3 4 5 6 7`）与每跳承载方式：`via P2P/IPC` 或 `via P2P/Direct` 为机内点对点（P2P）直连，`via NET/IB/...` 表示走了网卡。

判读紧盯三件事：通道顺序是否契合物理轨位排布；本该机内的跳数有没有掉到 `NET`；通道数是否明显偏少。对照线速时必须看 `busbw`，拿 `algbw` 直接比线速会把链路降速误判成正常。

:::caution[四个最容易踩的选路误判]
- **把 NCCL 当黑盒，从不看 INFO 日志和拓扑导出** → 容器漏设备时它不报错，只会静默走慢路。
- **拿 `algbw` 直接对照网卡线速** → 8 卡 AllReduce 差 1.75 倍，必须换算 `busbw` 才能对齐硬件上限。
- **为「稳定」写死算法与协议，换拓扑不重验** → 调优责任转到人身上，换机型或换代网卡立即失效。
- **以为通道数越多吞吐越高** → 通道过多导致每块过小，启动开销占比压过传输，吞吐反而下降。
:::

**一句话复述。** NCCL 先探测拓扑，再按拓扑和消息大小选环或树、选协议、定通道数；它只按自己看见的图选，选错了不报错，只是慢。

**自检：这次 AllReduce 哪几跳走了网卡、开了几个通道、为什么选这个算法？**

<details>
<summary>核对思路</summary>

查 `NCCL_DEBUG=INFO` 日志里每条 `Channel xx/yy` 的总数 `yy` 与 rank 顺序；看跳间标记是 `via P2P/IPC`、`via P2P/Direct` 还是 `via NET/IB/...`；结合消息大小判断延迟主导（Tree）还是带宽主导（Ring），并用 `busbw` 对照线速。

</details>

下一站：[第 6 站 排障](/explain/network/troubleshooting/)——平均带宽正常而 step 变慢时，如何把范围收到那一根线。

**延伸阅读。**

- [NCCL 用户指南·环境变量](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html) —— `NCCL_ALGO`、`NCCL_PROTO`、`NCCL_DEBUG_SUBSYS`、`NCCL_TOPO_DUMP_FILE` 的一手语义。
- [nccl-tests](https://github.com/NVIDIA/nccl-tests) —— `busbw` 与 `algbw` 的定义和跑法。
- [通信与拓扑](/explain/training/communication-and-topology/) —— 四种集合通信各传多少字节，先算清账再来选路。
