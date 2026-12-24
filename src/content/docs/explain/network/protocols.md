---
title: 第 2 站 协议
description: 同一份字节，IB 把不丢包做在链路层，RoCEv2 用 PFC 把丢换成停，以太加 TCP 让丢发生再重传，坏法各不相同。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
三种承载都在回答同一个问题——**不丢包靠什么保证**。IB 做在链路层硬件信用，RoCEv2 靠以太 PFC 逐跳配出来，以太加 TCP 不保证、靠端到端重传兜底；三者坏法完全不同。
:::

## 三种承载把「不丢包」放在不同层，坏法与代价完全不同

上一站看清了谁在同一毫秒向谁发，这一站看字节跑在哪种承载上。三种路线的可靠性落点、代价与故障形态截然不同：

| 承载路线 | 不丢包机制与转发方式 | 主要代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **IB（InfiniBand）** | 链路层硬件信用流控防缓冲溢出，按局部标识（LID）转发，不走 IP | 专用交换机、线缆与子网管理器生态绑定；物理 CRC 误码仍触发 RC 重传 | 链路降速至 `2X`、非 `PORT_ACTIVE` 或 CRC 误码涨 |
| **RoCEv2** | IB 传输层套 IP/UDP 外壳，靠 PFC + ECN 逐跳配出无损 | 沿途每跳手工配齐、与其它流量抢队列；PFC 按优先级停发会传染拥塞 | 暂停与重传统计同涨，换卡/升固件/改 VLAN 后失效 |
| **以太 + TCP** | 不保证无损，靠端到端丢包重传兜底 | 丢包赔超时（DCTCP 300 ms vs 正常 12.4 ms），多花 >20% CPU | 微突发触发频繁重传，step 尾延迟飙升 |

在 DCQCN 的 2 KB 消息实测中，TCP 用户态延迟为 25.4 微秒，而 RDMA 读写仅 1.7 微秒，TCP 还多消耗 20% 以上 CPU。多打一保证会触发丢包，用 TCP 跑训练等于每丢一包就赔掉一次交换。

## RoCEv2 只是 IB 传输层换外壳，PFC 靠 PAUSE 帧把丢换成停

融合以太网远程直接内存访问（RoCE）第二代并非新协议：它保留 IB 传输层，只把网络层换成 IP 以支持跨子网路由，把传输外层套上 UDP 供等价多路径（ECMP）散流，链路层落回以太网。

以太网本身允许丢包，RoCEv2 的「无损」靠优先级流控（PFC，IEEE 802.1Qbb）配出来：

```text
队列过阈值 → 向上游发 PAUSE 帧（携带暂停时长 quanta）→ 上游暂停该优先级发送
解除暂停   → 对端等 quanta 到期自动恢复，或本端水位回落后发 quanta=0 的 PAUSE 帧提前解除
```

PFC 没有独立的「恢复帧」，最多支持 8 个优先级，且只按**端口加优先级**生效、不区分流——一条流的拥塞会传染给共用该优先级的所有流。

## 先用 ibv_devinfo -v 验明承载与链路状态，再谈性能

排障第一步不是调参，而是确认这块网卡到底跑在哪种承载上：

```bash
ibv_devinfo -v
```

重点盯四个字段：`link_layer:`、`state`、`active_speed`、`active_width`。

- `link_layer` 为 `InfiniBand`：网卡在 IB 子网上，无损由硬件信用保证，转发表由子网管理器下发。
- `link_layer` 为 `Ethernet`：即 RoCEv2，没有 LID 也没有子网管理器，无损完全取决于沿途每一跳的 PFC 与显式拥塞通知（ECN）配置。
- `state` 不是 `PORT_ACTIVE`，或 `active_width` 掉到 `2X`：先修物理链路，再谈性能。

## 无损没配住会重传与暂停同涨，配对了仍会排队反压

线上常见两类征兆：一是暂停计数与重传统计同时涨，说明无损链路有断点；二是换卡、升级固件或改虚拟局域网（VLAN）后配置打回默认，监控上链路仍 `up`，计数却从零猛涨。

即便每跳配置全对，性能仍可能变差：无损只保证不丢包，不保证不排队。队列照样填满、反压沿路传染，这是[第 4 站 拥塞](/explain/network/congestion/)要拆解的问题。

:::caution[四个最容易踩的协议承载误判]
- **把 RoCE 当普通以太套办公网配置，或以为 RoCEv2 默认无损** → RoCEv2 无损没有默认值，靠每跳配齐，丢一包就赔一次交换。
- **以为 PFC 是拥塞控制** → 它只让上游停发，不让发送端降速，队列反而可能更长。
- **用几分钟大流吞吐测试判断无损** → 丢包发生在微突发里，平稳大流测不出来。
- **只在单端配 PFC** → 整条路径每一跳都必须认同一优先级，断一环就退化成丢包。
:::

**一句话复述。** IB 把不丢做在链路层，RoCEv2 把 IB 传输层套进 IP/UDP 并用 PFC 把丢换成停，普通以太让丢发生再重传——排障先问这块口跑的是哪一种。

**自检：这块网卡的不丢包，是协议自带的，还是配出来的？如何一眼确认？**

<details>
<summary>核对思路</summary>

跑 `ibv_devinfo -v` 看 `link_layer`：`InfiniBand` 是链路层信用流控自带无损；`Ethernet`（RoCEv2）是沿途每跳配 PFC 换来的；若走普通以太加 TCP 则根本不保证，全靠重传兜底。

</details>

下一站：[第 3 站 拓扑](/explain/network/topology/)——承载定下来后，算清这条路到底有多宽。

**延伸阅读。**

- [DCQCN（SIGCOMM'15）](https://conferences.sigcomm.org/sigcomm/2015/pdf/papers/p523.pdf) —— PFC 的局限与 ECN 降速的工程原文；配 RoCE 无损或怀疑 PFC 传染拥塞时读 §2。
- [IBTA 规范](https://www.infinibandta.org/ibta-specification/) —— RoCEv2 的封装定义在附录 A17；核对封装字段时查那一节。
- [rdma-core](https://github.com/linux-rdma/rdma-core) —— `ibv_devinfo`、`perfquery` 的实现与参数；看不懂命令字段时查。
