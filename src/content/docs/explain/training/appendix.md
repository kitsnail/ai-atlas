---
title: 附录 三条路线与术语速查
description: 按问题而不是按顺序读——从零跑起、作业跑不满、中断与恢复三条路线各经过哪几站，以及会挡路的术语。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着问题来，走对应路线；三条都不像，回[地图](/explain/training/)从头读，30–40 分钟。

## 路线 A　从零跑起一个多机作业

产出是一张能写进计划的结论：多少卡、怎么切、多久存一次、平台怎么接。

1. **[第 1 站 一次 step 的钱花在哪](/explain/training/cost-of-a-step/)**：看「一次 step 按 6N 算算力、按每参数 16 字节占显存」，把 FLOPs 估出来，再按 MFU 折算成卡时。
2. **[第 2 站 并行与显存](/explain/training/parallelism-and-memory/)**：看「切什么决定通信频率，ZeRO 只是 DP 的分片存法」与「省显存是用通信、算力或带宽去换」，定 TP 机内、PP/DP 跨机与 ZeRO/重计算取舍。
3. **[第 3 站 通信与拓扑](/explain/training/communication-and-topology/)**：对照「机内机间带宽差一个数量级，切法与 rail 必须顺着拓扑走」与「上线前先验 NVLink 状态，掉一条链路 TP 就会退回 PCIe」，核对 rail 与链路状态。
4. **[第 5 站 稳定性与容错](/explain/training/fault-tolerance/)**：看「千卡故障是算术，最优 checkpoint 间隔与四样恢复状态缺一不可」，按故障率算术定 checkpoint 间隔。
5. **[第 6 站 平台与调度](/explain/training/platform-and-scheduling/)**：看「调度机制与慢节点排查各换收益，也各有代价」，结合[成组调度与队列准入](/explain/training/gang-scheduling-and-queues/)和[共享配额借用与抢占](/explain/training/quota-and-preemption/)敲定配额、成组调度与拓扑感知。

不看：第 4 站的机制。数据管线先按经验配，跑起来再回来调。

## 路线 B　作业跑不满

产出是先定位到层，再改一个参数，而不是先加卡。

1. **[第 4 站 数据与存储](/explain/training/data-and-storage/)**：按「现场看十秒利用率时间序列，锯齿就是饥饿的指纹」先判是否锯齿；是锯齿，回看「四段供给管线任一跟不上就会饿卡，10 GB/s 持续读必须靠分片并发」到此为止。
2. **[第 3 站 通信与拓扑](/explain/training/communication-and-topology/)**：不是锯齿就量通信——按「四种集合通信各管一步，同步一次梯度要付近两倍数据量」对照 nccl-tests，并查「通信优化都在用显存与编排换带宽，失效会直接写进耗时」。
3. **[第 2 站 并行与显存](/explain/training/parallelism-and-memory/)**：显存打满或切法失衡，回看「训练显存拆成四份账，7B 单卡 80 GB 注定装不下」与「训练前后看一次显存，跳上去的那截就是激活」。
4. **[第 5 站 稳定性与容错](/explain/training/fault-tolerance/)**：只有个别卡慢，看「硬故障、慢节点、静默损坏表现各异，必须按证据分流」，按 step time 分布找慢节点。
5. **[第 6 站 平台与调度](/explain/training/platform-and-scheduling/)**：以上都正常，按「三层可观测按证据落点切分，缺一层就盲」与「排不上先查 Kueue 队列，再分配额还是排队」排查拓扑约束或配额瓶颈。

不看：第 1 站。除非你要向上解释「MFU 40% 是常态，先排查芯片有没有降频」。

## 路线 C　作业中断与恢复

产出是一套故障处置顺序和一份 checkpoint 策略。

1. **[第 5 站 稳定性与容错](/explain/training/fault-tolerance/)**：先按「硬故障、慢节点、静默损坏表现各异，必须按证据分流」分流，再按「现场先落 XID 证据再隔离坏卡，不要盲目整作业重试」落证隔离，结合「容错手段都在有效训练时间占比、带宽与复杂度之间做取舍」定策略。
2. **[第 6 站 平台与调度](/explain/training/platform-and-scheduling/)**：按「排不上先查 Kueue 队列，再分配额还是排队」核对准入与驱逐信号，确认不是被抢占或起不来，细节见[成组调度与队列准入](/explain/training/gang-scheduling-and-queues/)和[共享配额借用与抢占](/explain/training/quota-and-preemption/)。
3. **[第 2 站 并行与显存](/explain/training/parallelism-and-memory/)**：恢复后 OOM，回看「训练显存拆成四份账，7B 单卡 80 GB 注定装不下」，核对切法或 batch 是否跟着世界大小调整。

不看：第 3、4 站。通信和数据管线在恢复场景里排不上号。

## 术语速查

只收正文出现过、第一次遇到会挡路的词；能用一句话说清的，不写第二句。「站」列是它被讲清楚的地方，不是它第一次出现的地方。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| 6N | 每 token 训练约 6 倍参数量的浮点运算，前向 2N、反向 4N | [1](/explain/training/cost-of-a-step/) |
| MFU | 实际 FLOP/s 除以芯片峰值，训练的健康指标 | [1](/explain/training/cost-of-a-step/) |
| loss scaling | 混合精度下把损失放大，避免小梯度掉成 0 | [1](/explain/training/cost-of-a-step/) |
| 激活 | 前向中间结果，反向要用，所以得存着 | [2](/explain/training/parallelism-and-memory/) |
| 重计算 | 不存激活，反向时再算一遍，用算力换显存 | [2](/explain/training/parallelism-and-memory/) |
| DP | 数据并行，切 batch，每步同步一次梯度 | [2](/explain/training/parallelism-and-memory/) |
| TP | 张量并行，切层内矩阵，每层都要通信 | [2](/explain/training/parallelism-and-memory/) |
| PP | 流水线并行，按层切，边界传激活 | [2](/explain/training/parallelism-and-memory/) |
| EP | 专家并行，把专家分到不同卡，走 AllToAll | [2](/explain/training/parallelism-and-memory/) |
| ZeRO | 把优化器状态、梯度、参数依次切片，省显存换通信 | [2](/explain/training/parallelism-and-memory/) |
| FSDP | 全分片数据并行，ZeRO-3 的框架实现 | [2](/explain/training/parallelism-and-memory/) |
| AllReduce | 人人出梯度，归约后人人拿到和 | [3](/explain/training/communication-and-topology/) |
| AllGather | 各出一份，拼成完整一份 | [3](/explain/training/communication-and-topology/) |
| ReduceScatter | 先归约，再把结果切开分给各卡 | [3](/explain/training/communication-and-topology/) |
| AllToAll | 人人把不同的份发给不同的人 | [3](/explain/training/communication-and-topology/) |
| NVLink | 机内 GPU 互联，单卡 900 GB/s 双向，折单向 450 | [3](/explain/training/communication-and-topology/) |
| IB | InfiniBand，机间网络，NDR 单端口 50 GB/s，单向口径 | [3](/explain/training/communication-and-topology/) |
| RoCE | 在以太网上跑 RDMA，要靠拥塞控制保尾延迟 | [3](/explain/training/communication-and-topology/) |
| NCCL | NVIDIA 的集合通信库，负责选算法和路径 | [3](/explain/training/communication-and-topology/) |
| rail | 每台机器同位网卡组成的一条跨机通路 | [3](/explain/training/communication-and-topology/) |
| 气泡 | 流水线填充与排空时 GPU 的空转 | [2](/explain/training/parallelism-and-memory/) |
| Tokenize | 把文本切成 token，纯 CPU，应在预处理阶段做完 | [4](/explain/training/data-and-storage/) |
| 分片 | 把许多小文件打成一个大文件，读得出顺序带宽 | [4](/explain/training/data-and-storage/) |
| MTBF | 平均无故障时间，用来算集群多久坏一次 | [5](/explain/training/fault-tolerance/) |
| XID | GPU 的异常事件码，硬故障的主要证据 | [5](/explain/training/fault-tolerance/) |
| ECC | 显存纠错码，不可纠正的那类必须隔离 | [5](/explain/training/fault-tolerance/) |
| 静默数据损坏 | 算错了却不报错，靠 loss 与校验和发现 | [5](/explain/training/fault-tolerance/) |
| checkpoint | 定期存下模型、优化器、数据位置和随机数状态 | [5](/explain/training/fault-tolerance/) |
| 成组调度（gang scheduling） | 整组 Pod 一起起或一起不起，避免半组死锁 | [6](/explain/training/platform-and-scheduling/)、[成组调度](/explain/training/gang-scheduling-and-queues/) |
| ClusterQueue / Cohort | Kueue 的集群队列与共享配额池，决定跨团队借用与抢占边界 | [6](/explain/training/platform-and-scheduling/)、[配额与抢占](/explain/training/quota-and-preemption/) |
| PodGroup（minMember） | Volcano / Coscheduling 的成组对象，按最小成员数原子绑定节点 | [6](/explain/training/platform-and-scheduling/)、[成组调度](/explain/training/gang-scheduling-and-queues/) |
| goodput | 有效训练时间占比，扣掉故障、恢复和等待 | [6](/explain/training/platform-and-scheduling/) |
