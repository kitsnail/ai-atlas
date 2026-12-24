---
title: 第 3 站 通信与拓扑
description: 四种集合通信各管一步；同步一次梯度要两倍数据量，机内机间差一个数量级，切法只能跟着拓扑走。
stage: budding
sidebar:
  order: 3
---

:::note[核心结论]
**四种集合通信各管一步，环状 AllReduce 每卡要搬近两倍数据量**；机内 NVLink 与机间网卡单向带宽差 9 倍，切分必须顺着物理拓扑走。
:::

<figure class="atlas-figure">
  <img src="/diagrams/training/topology-nvlink-vs-rail.svg" alt="单机 8 卡 NVLink 450 GB/s 域与跨机 IB NDR 50 GB/s 同号网卡 Rail 拓扑对比" />
  <figcaption>图 1　机内 NVLink（单向 450 GB/s）与跨机 IB NDR 同号网卡 Rail（单向 50 GB/s）的 9 倍带宽断崖。</figcaption>
</figure>

## 四种集合通信各管一步，同步一次梯度要付近两倍数据量

DP、ZeRO 与标准 TP 用前三种原语，EP（专家并行）与 Ulysses 序列并行用 AllToAll，不可混用。

| 原语 | 数据怎么搬 | 典型用途 |
| --- | --- | --- |
| **AllReduce** | 人人出梯度，归约后人人拿到和 | DP 同步梯度、TP 层内同步 |
| **AllGather** | 各出一份，拼成完整一份 | ZeRO-3 取参数 |
| **ReduceScatter** | 先归约，再切开分给各卡 | ZeRO 存梯度分片 |
| **AllToAll** | 人人把不同的份发给不同的人 | EP（专家并行）、Ulysses 序列并行 |

环状 AllReduce 分 ReduceScatter 和 AllGather 两趟，小消息延迟主导时 NVIDIA 集合通信库（NVIDIA Collective Communications Library，NCCL）会改走树形 `log N` 跳，大消息才换回环。

```text
环状 AllReduce = 两趟 × (N−1)/N = 2(N−1)/N 倍数据量（N 大时逼近 2S）
小消息树形跳数 = log N 跳（避开环状 N−1 步延迟）
32 层 TP 通信  = (前向 2 次 + 反向 2 次) × 32 层 = 128 次/步（前向 64 + 反向 64）
DP 梯度同步    = 逻辑每步 1 次全量梯度（框架按梯度桶分批重叠发送）
```

TP 每层注意力输出与 MLP 输出投影各做一次 AllReduce，128 次同步紧贴计算窗，次数越多带宽压力越大，因此很难走出机箱。

## 机内机间带宽差一个数量级，切法与 rail 必须顺着拓扑走

同按单向口径算，H100 的 NVLink 单卡双向 900 GB/s（单向 450 GB/s），机间 InfiniBand NDR 单端口约 50 GB/s，两者相差 9 倍。

正因这道物理断崖，TP 只能锁在机内 NVLink 域，PP 与 DP 才放机间。所谓 rail 优化，是把每台机器同网卡位号的 GPU 划成一组，让跨机流量各走各轨，不在 spine 层争抢。

## 上线前先验 NVLink 状态，掉一条链路 TP 就会退回 PCIe

快链路是不是真通着，跑一条只读命令就能确认：

```bash
nvidia-smi nvlink -s
```

输出会列出每张卡每条 NVLink 的速率与状态。全部显示 Active 且速率吻合规格表才算通过；哪怕掉一条成 inactive，TP 组都会退回 PCIe，扩展效率当场掉一半。

## 通信优化都在用显存与编排换带宽，失效会直接写进耗时

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **拓扑感知与层级 AllReduce** | 先在本机归约，机间只传零头 | 须感知物理拓扑，作业落同组 rail | 调度打散跨 spine，带宽掉半、NCCL 占比升 |
| **通信重叠** | 梯度分桶与反向计算错开 | 多占一份桶显存，实现更复杂 | 重叠失效，step time 近乎计算加通信全额相加 |
| **调大梯度桶** | 减少通信次数，摊薄启动开销 | 显存上升，尾延迟变长 | 触发 OOM，或最后一个桶单独拖慢整步 |

:::caution[五个容易踩的通信与拓扑误判]
- **用理论带宽算时间** → 集合通信到不了线速，须用 `nccl-tests` 实测 bus bandwidth 对照。
- **以为 NCCL 自动选最优路径** → 它只按可见拓扑挑路径，容器和网卡绑错就会选错。
- **把 AllReduce 当唯一通信** → PP 是点对点传激活，EP 是 AllToAll，通信模式完全不同。
- **用 IB 数据估 RoCE** → 融合以太网 RDMA（RDMA over Converged Ethernet，RoCE）拥塞控制没配对，尾延迟可差一个量级。
- **把双向带宽当单向用** → 900 GB/s 是上下行之和，算单向传输必须除以二。
:::

**一句话复述。** 四种原语分工不同，同步一次梯度要搬近两倍数据量，机内机间带宽差 9 倍，切法只能跟着拓扑走。

**自检：为什么 TP=8 通常止步单机，而 DP 能铺到几百台机器？**

<details>
<summary>核对思路</summary>

TP 每层都要做 AllReduce，通信量与计算量之比随卡数上涨，只有留在机内 NVLink 域才划算；DP 逻辑上每步只同步一次梯度且可按桶重叠，跨机也付得起。

</details>

下一站：[第 4 站 数据与存储](/explain/training/data-and-storage/)——算力和通信都够时，看 GPU 为什么还会空转。

**延伸阅读。**

- [nccl-tests](https://github.com/NVIDIA/nccl-tests) —— bus bandwidth 与 algbw 的定义；怀疑通信是瓶颈时，拿实测值对照理论值。
- [NCCL 用户指南](https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/) —— 四种集合通信的准确语义与算法选择；写代码选错接口时读。
- [NVIDIA NVLink / NVSwitch](https://www.nvidia.com/en-us/data-center/nvlink/) —— 900 GB/s 与全互联拓扑的出处；核对带宽数字时只看表。
