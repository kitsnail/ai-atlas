---
title: 第 2 站 协议
description: 同一份字节，IB 把不丢包做在链路层，RoCEv2 用 PFC 把丢换成停，以太加 TCP 让丢发生再重传，坏法各不相同。
stage: seedling
sidebar:
  order: 2
---

**你在哪。** 上一站看清了谁在同一毫秒向谁发，这一站问这些字节跑在什么承载上。主线一句话：三种承载都要回答同一个问题——不丢包靠什么保证；IB 答在链路层，RoCEv2 答在以太的优先级流控上，普通以太干脆不保证，让端到端重传兜底。

**三件必须记住的事。** 一是 IB（InfiniBand）的无损是硬件带的：接收端按缓冲余量预先发出信用额度，发送端只发信用允许的量，从而消除**缓冲区溢出（拥塞）丢包**；不过物理链路误码（CRC 错误）仍会丢包并触发 IB RC 传输层重传。交换机按局部标识（Local Identifier，LID）转发，不经过 IP，代价是整套专用交换机、线缆与管理绑在一个生态里。二是融合以太网远程直接内存访问（Remote Direct Memory Access over Converged Ethernet，RoCE）第二代不是新协议，是 IB 的传输层换了外壳：保留 IB 传输层，把网络层换成 IP、链路层换成以太；IP 为了跨子网路由，UDP 为了等价多路径（Equal-Cost Multi-Path，ECMP）能散流。以太本身会丢，「不丢」靠优先级流控（Priority-based Flow Control，PFC，IEEE 802.1Qbb）配出来：队列过阈值就向上游发携带暂停时长 `quanta` 的 PAUSE 帧。PFC 没有独立的「恢复帧」，对端在 `quanta` 计时到期后自动恢复发送，或由本端在队列水位回落后主动发一帧 `quanta=0` 的 PAUSE 帧提前解除暂停。PFC 最多八个优先级，按端口加优先级生效、不区分流：一条流的拥塞会传染给共用该优先级的所有流。三是普通以太加 TCP 把可靠性放在端到端：丢了就重传，重传要等超时，数据中心 TCP（Data Center TCP，DCTCP）生产环境里这个超时是 300 毫秒，而一次正常交换 12.4 毫秒；数据中心量化拥塞通知（Data Center Quantized Congestion Notification，DCQCN）测的 2 KB 消息，TCP 用户态延迟 25.4 微秒，RDMA 读写 1.7 微秒，还多花 20% 以上 CPU。所以用 TCP 跑训练，每丢一个包就赔掉一次交换，而多打一保证会丢。

这块口跑的是哪一种，看一眼就知道：

```bash
ibv_devinfo -v
```

看到每块网卡的字段：`link_layer:` 一行写 `InfiniBand` 或 `Ethernet`，另有 `state`、`active_speed`、`active_width`，其余字段随驱动与模式而异。判读：`InfiniBand` 说明这块口在 IB 子网上，无损由硬件保证、转发表由子网管理器下发；`Ethernet` 就是 RoCEv2，没有 LID 也没有子网管理器，无损取决于沿途每一跳的 PFC 与显式拥塞通知（Explicit Congestion Notification，ECN）配置。`state` 不是 `PORT_ACTIVE`，或 `active_width` 掉到 `2X`，先修链路再谈性能。

**代价与征兆。** 代价各在一头：IB 要专用交换机与线缆；RoCEv2 复用现网，但 PFC/ECN 要在每一跳手工配齐，还要与其它流量抢队列；以太加 TCP 最省事，赔的是几百毫秒重传加一笔 CPU。征兆有两类：暂停计数与重传统计同时涨，说明无损没配住；以及换卡、升级固件、改虚拟局域网（Virtual Local Area Network，VLAN）之后打回默认，计数从零涨，监控上链路却一直 up。还有一类是配置对了性能仍差：无损只保证不丢，不保证不排队，队列照样满、反压照样沿路传染，那是第 4 站的事。

**容易走错的地方。** 把 RoCE 当普通以太，直接套用办公网那套交换配置：训练里丢一个包赔的是一个交换。把 IB 的默认无损当成 RoCEv2 的默认：RoCEv2 的无损没有默认值，它是你配出来的。以为 PFC 是拥塞控制：它只让上游停发，不让发送端降速，队列反而可能更长。用吞吐测试判断无损：丢包在微突发里，跑几分钟大流看不出来。只在一端配：PFC 要整条路径都认这个优先级，断一环就退化成丢包。

**一句话检验：这块网卡的不丢包，是协议自带的，还是配出来的？** 答案在 `link_layer` 那一行：IB 是链路层信用流控带的，RoCEv2 是 PFC 在每一跳配出来的，以太加 TCP 根本不保证，只靠重传兜底。一句话复述：IB 把不丢做在链路层，RoCEv2 把 IB 的传输层套进 IP 和 UDP、用 PFC 把丢换成停，普通以太让丢发生再靠重传补救——三种承载的坏法不同，所以排障先问这块口跑的是哪一种。下一站换个角度：这条路有多宽。

**延伸阅读。**

- [DCQCN（SIGCOMM'15）](https://conferences.sigcomm.org/sigcomm/2015/pdf/papers/p523.pdf) —— PFC 的局限与 ECN 降速的工程原文；配 RoCE 无损或怀疑 PFC 传染拥塞时读 §2。
- [IBTA 规范](https://www.infinibandta.org/ibta-specification/) —— RoCEv2 的封装定义在附录 A17；核对封装字段时查那一节。
- [rdma-core](https://github.com/linux-rdma/rdma-core) —— `ibv_devinfo`、`perfquery` 的实现与参数；看不懂命令字段时查。
