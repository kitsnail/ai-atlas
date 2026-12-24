---
title: 第 4 站 调度与延迟
description: TTFT 是排队加预填充，TPOT 是每步解码加批内竞争。把两个数分开测，才知道该调什么。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
线上“变慢”必须拆成三个独立指标：**TTFT** 管首字等待、**TPOT** 管整条请求的平均出字速度、**ITL** 管相邻两步的瞬时抖动。三者病因不同、修法不同，只看平均延迟无法归因。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/request-timeline.svg" alt="一次推理请求的时间线：提交后经排队与预填充产出首字（TTFT），随后进入解码步 1 到 N 直至结束，标出请求级平均 TPOT 与步间瞬时 ITL" />
  <figcaption>图 1　一次推理请求的时间线，拆出 TTFT、请求级平均 TPOT 与步间瞬时 ITL。</figcaption>
</figure>

## TTFT、TPOT、ITL 各管一段慢

| 指标 | 定义 | 主要被谁拖慢 |
| --- | --- | --- |
| **TTFT**（首字延迟，Time To First Token） | 提交到第 1 个 token 出来 | **排队时间 + 预填充时间**；排队 ≈ 前面积压 token 数 ÷ 当前吞吐，预填充随输入长度增长 |
| **TPOT**（请求级平均每输出 token 耗时，Time Per Output Token） | `(T_end − T_first) ÷ (N − 1)` | 单步解码带宽与批内并发竞争 |
| **ITL**（步间瞬时间隔，Inter-Token Latency） | 相邻两个输出 token 的间隔 | 分块预填充插队时的瞬时阻塞——整条 TPOT 变化不大，但单步 ITL 会出尖刺 |

看排队先看**积压了多少 token**，而不是队列里有几个人——十个人各用一秒和一个用十秒，等的是同一个数。在权重读取占主导的小批区间，多进来一个请求只多读它自己的 KV，单步只是略长、不会成倍拉长，同批长短请求互相拖累就体现在这里。

## 现场把三个指标分开查

线上看板至少要同时看 TTFT、TPOT、ITL 的 **p50 和 p99**；在单机上可先查引擎汇总计数（端口以实际部署为准）：

```bash
curl -s localhost:8000/metrics | grep -E '^vllm:(time_to_first_token|time_per_output_token|inter_token_latency)_seconds_(sum|count)'
```

三个直方图分别对应 TTFT、请求级 TPOT、步间 ITL（完整分位数在 Prometheus 用 `histogram_quantile` 算）：

- **TTFT 涨、TPOT / ITL 稳** → 问题在排队积压或输入过长，先查并发限流和队列深度。
- **三者一起涨** → 预填充和解码争抢同一份显存带宽，轮到查 KV 水位与 HBM 带宽瓶颈。

## 调度的四种手段与代价

| 手段 | 解决什么 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **抢占（preemption）** | KV 不够时换出请求，保住新请求 TTFT | 被抢占请求稍后重算，白费算力 | 抢占计数上升、p99 出现尖刺 |
| **PD 分离**（预填充-解码分离） | 两类负载分实例、各按瓶颈扩容 | 实例间传输 KV，部署复杂度上升 | KV 传输成新瓶颈、PD 比例调不平 |
| **限流** | 保住服务等级目标（Service Level Objective，SLO） | 超额请求被拒或排队 | 429 变多、排队时长上升 |
| **分块预填充** | 切碎长预填充，避免整段堵住解码 | 每步多一次调度开销 | 块切得太碎时吞吐明显下滑 |

:::caution[四个最容易踩的延迟误判]
- **只看平均延迟** → 平均值会掩盖排队和长尾，p99 才是用户真实遇到的体验。
- **TTFT 慢 = 模型算得慢** → 多数时候是排队积压或输入太长，与模型单步速度无关。
- **PD 分离一定更快** → 低负载下省不了排队，反而白多一次 KV 传输。
- **把尖刺当容量不足** → 瞬时尖刺多半是抢占；持续抬高（到达率长期超过服务率、队列只增不减）才是容量不够。
:::

**自检：用户说首字变慢，你用什么证据区分排队、预填充慢、KV 不足？**  
下一站：[第 5 站 并行与互联](/explain/inference/parallelism-and-interconnect/)——一台机器装不下、也分摊不完时，模型怎么按互联拓扑切开。

**延伸阅读。**

- [Sarathi-Serve（OSDI'24）](https://arxiv.org/abs/2403.02310) —— 问题定义与分块预填充机制；理解 TTFT 与 TPOT 取舍时读前半。
- [Orca（OSDI'22）](https://www.usenix.org/conference/osdi22/presentation/yu) —— continuous batching 的出处，读 introduction 就够。
- [DistServe（OSDI'24）](https://arxiv.org/abs/2401.09670) —— PD 分离的动机与代价；判断该不该拆时读。
