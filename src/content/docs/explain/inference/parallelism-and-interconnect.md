---
title: 第 5 站 并行与互联
description: 张量并行每层要做 2 次 all-reduce，只在 NVLink 域内划算；跨机切模型靠流水线并行，代价是流水线气泡。
stage: seedling
sidebar:
  order: 5
---

**你在山腰往上看。** 上一站是单机内的调度，这一站向外：一台机器装不下、也扛不住时，模型怎么切开。

<figure class="atlas-figure">
  <img src="/diagrams/inference/tp-vs-pp.svg" alt="张量并行在机内 NVLink 域每层切分并做层内 all-reduce，流水线并行跨机按层切分并在段间边界传激活且存在流水线气泡" />
  <figcaption>图 1　张量并行（TP）与流水线并行（PP）的切分边界与通信位置对比。</figcaption>
</figure>

**三件必须记住的事。** 一是张量并行（Tensor Parallelism，TP）切单层矩阵：标准 Transformer 每层含 Attention 与 FFN 两个子层，Megatron 风格 TP 在每个子层末尾都要把部分和加齐再往下走，因此每生成一个 token，每层做 2 次 all-reduce，L 层共做 2L 次串行往返（32 层即 64 次，80 层即 160 次）。这段等待摊不进计算里，于是它必须待在 NVLink/NVSwitch 域内——一张 HGX 机器正好 8 卡、NVSwitch 把 8 卡连成一片，所以甜点是单机 8 卡，不是 4 也不是 16。出域要过网卡，差距在同一口径下算：H100 的 NVLink 4 标称 900 GB/s 是双向，折成单向 450 GB/s；一张 NDR 网卡 400 Gb/s 折成 50 GB/s 单向；450 除以 50 是 9 倍，交换机的往返延迟还没算进去。二是流水线并行（Pipeline Parallelism，PP）按层切到多机，只在段与段之间的 P−1 个边界各传一次激活，每 token 也就 P−1 次，和 TP 的 2L 次不是一个量级；但后段要等前段，填充和排空期间有 GPU 空转，空转占比约是「段数减一」除以「micro-batch 数加段数减一」，所以 micro-batch 越多气泡越小，代价是同时在飞的激活都占显存，占用反而越高。三是切法由拓扑决定，不由参数量决定：世界大小等于 TP 乘 PP（专家并行视实现），目标是让最频繁的通信留在最快的链路上，TP 走 NVLink，PP 走网络，顺序不能反。专家并行（Expert Parallelism，EP）用于混合专家（Mixture of Experts，MoE）模型，它的问题不是通信量，是负载不均——每个 token 只路由到少数几个专家，忙的专家排队、闲的干等，最慢的那个专家决定整批的速度。

切法落没落到快链路上，看一眼就知道：

```bash
nvidia-smi topo -m
```

看到一张卡间连接矩阵：`NV#` 表示同一条 NVLink 链路，`SYS` 表示要过 PCIe 和 CPU。TP 组只应落在 `NV#` 覆盖的卡上；出现 `SYS`，说明这一步已经跨出了快链路。

**代价与征兆。** TP 的每卡通信量并不随卡数一直涨：环式 all-reduce 每卡收发 2(N−1)/N 倍激活大小，N 一大就贴着 2 倍封顶；涨的是环上的步数 2(N−1)，每一步都要等最慢的那张卡，所以扩展效率——N 卡实测加速比除以 N——随 N 下降，出了 NVLink 域则是断崖，征兆是 NCCL 时间占比升高。PP 的气泡浪费算力，征兆是 GPU 利用率周期性空转、micro-batch 调大后显存吃紧。EP 的 all-to-all 吃网络，征兆是专家热点、尾延迟抖动。

**容易走错的地方。** 认为卡多就一定快——通信和气泡会吃掉收益，两组 8 卡各自服务往往胜过 16 卡硬切。把 TP 跨机部署——跨机 all-reduce 通常得不偿失。忽略拓扑——同一个 TP 组跨出机柜、要经数据中心两层网络里的上层 spine 交换机，链路就从 450 GB/s 单向掉到 50 GB/s 单向，这不是差一档，是差一个数量级。先测实际通信带宽再决定切法——纸面 NVLink 带宽不等于集合通信能达到的带宽：纸面数字多是双向，比较前先折半；折完集合通信还要再打一次折，大消息下 bus bandwidth 也到不了线速。两项叠加，账面上差一半是常事。

**一句话检验：为什么 8 卡机内 TP 通常是甜点，TP=16 跨两台机器往往不划算？** 一句话复述：TP 用通信换单层并行，PP 用气泡换跨机扩展，切法跟着拓扑走，不跟着卡数走。下一站：切好的一组装进 Kubernetes，从提交到首字，每一层都会坏。

**延伸阅读。**

- [vLLM 文档：Distributed Inference](https://docs.vllm.ai/en/stable/serving/distributed_serving.html) —— TP、PP、EP 各切什么、通信模式是什么；选切法前先看它。
- [nccl-tests](https://github.com/NVIDIA/nccl-tests) —— bus bandwidth 与 algbw 的定义；判断通信是否成为瓶颈时拿它对照。
- [NVIDIA NVLink/NVSwitch](https://www.nvidia.com/en-us/data-center/nvlink/) —— 拓扑图与带宽数字；想弄清 TP 为什么止步 8 卡，看图就够。
