---
title: 附录 三条路线与术语速查
description: 按问题而不是按顺序读：掉速先查一根线，跑不满先分丢包与反压，建网先比无损放在哪一层；末尾是 30 个术语的速查。
stage: budding
sidebar:
  order: 99
---

不必从头读。带着问题走对应路线，二十分钟拿到可写进工单的结论；三条都不像，回[地图](/explain/network/)顺着读。

## 路线 A　掉速或报错，先锁定一根线

问题：昨天还正常，今天 step 时长翻倍或集合通信超时——是网坏了，还是配错了？

1. **[第 6 站 排障](/explain/network/troubleshooting/)**：按三步查链路是否 `ACTIVE` 且跑满速率、误码计数两次采样差值、perftest 裸链路带宽，先坐实或排除坏线。
2. **[第 4 站 拥塞](/explain/network/congestion/)**：裸链路正常但 `busbw` 差，看 `ethtool -S` 的 PFC 暂停计数——`tx_prio3_pause` 涨是本机入口快满向上游发暂停，`rx_prio3_pause` 涨是被下游叫停，两向同涨即反压传染。
3. **[第 1 站 流量形状](/explain/network/traffic-shape/)**：暂停计数全零、均值不高而 p99 拖尾、丢弃计数在涨，属于多打一（incast）流量形状问题，而非硬件故障。

不看：[第 2 站](/explain/network/protocols/)、[第 3 站](/explain/network/topology/)、[第 5 站](/explain/network/collective-path/)。走完拿到结论：坏线、反压、形状三选一，附一条命令。

## 路线 B　跑不满，但监控一切正常

问题：step 稳定偏慢、网卡利用率不高、交换机不报错——带宽丢在哪一段？

1. **[第 4 站 拥塞](/explain/network/congestion/)**：先分丢包还是反压；拥塞代价全在尾延迟，均值对不上卡顿。
2. **[第 1 站 流量形状](/explain/network/traffic-shape/)**：算一次全归约里多少发送端同毫秒打同一端口，队列按 `(N−1)×线速` 涨，缓冲按字节算。
3. **[第 3 站 拓扑](/explain/network/topology/)**：按线速除超订比折算跨 pod 带宽（如 `50 GB/s ÷ 7 ≈ 7.1 GB/s`），先排除结构性折扣。
4. **[第 5 站 集合通信路径](/explain/network/collective-path/)**：查 NCCL 日志的通道数与 `via NET`，确认通道未偏少、机内跳数没掉到网卡。

不看：[第 2 站](/explain/network/protocols/)（暂停与丢弃干净时可跳过）、[第 6 站](/explain/network/troubleshooting/)。走完归因四选一：拥塞、形状、超订比、NCCL 选路。

## 路线 C　要建网，或在两种承载间选一个

问题：新集群预算有限，选 IB 还是 RoCEv2？超订比开多大，卡和交换机怎么摆？

1. **[第 2 站 协议](/explain/network/protocols/)**：比较三种承载把「不丢包」放哪一层——IB 链路层自带，RoCEv2 逐跳配出，以太加 TCP 靠重传兜底，定下运维成本。
2. **[第 3 站 拓扑](/explain/network/topology/)**：用胖树规模算式、超订比折算与轨（rail）跳数，定下拓扑与交换机数量。
3. **[第 4 站 拥塞](/explain/network/congestion/)**：选 RoCEv2 就必须明确暂停帧、ECN 标记与 DCQCN 降速由谁配、换代后怎么重调。
4. **[第 5 站 集合通信路径](/explain/network/collective-path/)**：拓扑摆好 NCCL 才认得出；`NCCL_CROSS_NIC` 与 `NCCL_IB_HCA` 决定跨轨策略与网卡列表是否交给软件。

不看：[第 1 站](/explain/network/traffic-shape/)只需知晓多打一为何逼出无损；[第 6 站](/explain/network/troubleshooting/)上线后再看。若需横向对照 Pod 网络基准，补读[Pod 网络性能基准专题](/explain/network/pod-network-performance/)。

## 术语速查

只收六站正文出现过、首次遇到会挡路的词。一句话说不清的，点对应站精读。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| incast（多打一） | N 个发送端同时打一个接收方，末段是公共瓶颈 | [1](/explain/network/traffic-shape/) |
| 全归约（AllReduce） | 所有卡求和，结果人人一份 | [1](/explain/network/traffic-shape/) |
| 全收集（AllGather） | 各出一块，拼成整份 | [1](/explain/network/traffic-shape/) |
| 归约散射（ReduceScatter） | 先归约再散开，形状同全收集 | [1](/explain/network/traffic-shape/) |
| 全交换（AllToAll） | 人人向所有人发不同的份，端口上 N−1 条来向 | [1](/explain/network/traffic-shape/) |
| ToR | 机架顶交换机，一柜的卡先汇到它 | [1](/explain/network/traffic-shape/) |
| p99 | 最慢百分之一的分位，step 只看它 | [1](/explain/network/traffic-shape/) |
| RTO | 丢包后等重传的时间，一次 300 毫秒 | [1](/explain/network/traffic-shape/) |
| IB | 专用网络，无损由链路层信用流控保证 | [2](/explain/network/protocols/) |
| LID | IB 的局部地址，交换机按它转发、不过 IP | [2](/explain/network/protocols/) |
| RoCEv2 | IB 传输层套进 IP 与 UDP，跑在以太上 | [2](/explain/network/protocols/) |
| PFC | 队列过阈值向上游发暂停帧，按优先级停 | [2](/explain/network/protocols/) |
| ECN | 队列将满时给包打标，让发送端早退 | [2](/explain/network/protocols/) |
| 无损 | 链路不丢包；IB 自带，RoCEv2 要逐跳配 | [2](/explain/network/protocols/) |
| 胖树 | k 元三层结构，等价路径 k²/4 条 | [3](/explain/network/topology/) |
| 超订比 | 端侧带宽除以跨层带宽；跨 pod 带宽为线速除 O | [3](/explain/network/topology/) |
| 轨（rail） | 同号网卡接同一台叶子，同轨只走一跳 | [3](/explain/network/topology/) |
| 队头阻塞 | 一个优先级里不堵的流被一起停住 | [4](/explain/network/congestion/) |
| 反压 | 暂停逐跳向上游传，一台慢机拖一条路径 | [4](/explain/network/congestion/) |
| 深缓冲 | 用大缓冲把拥塞藏起来，代价是排队更久 | [4](/explain/network/congestion/) |
| DCQCN | 把拥塞标记换算成降速与恢复 | [4](/explain/network/congestion/) |
| NCCL | 先探拓扑，再选算法、协议、通道数 | [5](/explain/network/collective-path/) |
| 环状（Ring） | 每进程 2(N−1) 步，总量逼近 2S | [5](/explain/network/collective-path/) |
| 树状（Tree） | 步数 log N 量级，小消息比环快 | [5](/explain/network/collective-path/) |
| 通道（Channel） | 一条环一个通道，通道数定并行度 | [5](/explain/network/collective-path/) |
| algbw | 算法带宽，直接比线速会误判 | [5](/explain/network/collective-path/) |
| busbw | 总线带宽，AllReduce 为 algbw × 2(N−1)/N（AllGather/ReduceScatter 为 (N−1)/N） | [5](/explain/network/collective-path/) |
| FEC | 前向纠错；原地纠回只增固定百纳秒延迟，未纠回才丢包重传 | [6](/explain/network/troubleshooting/) |
| CRC | 以太侧看误码的计数器 | [6](/explain/network/troubleshooting/) |
| ACTIVE / 4X | IB 端口状态与宽度，ACTIVE 也可能是 2X | [6](/explain/network/troubleshooting/) |
