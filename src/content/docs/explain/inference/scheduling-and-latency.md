---
title: 第 4 站 调度与延迟
description: TTFT 是排队加预填充，TPOT 是每步解码加批内竞争。把两个数分开测，才知道该调什么。
stage: seedling
sidebar:
  order: 4
---

**你在山腰的调度台。** 上一站说分摊会拉长等待，这一站把「慢」拆成能分别测量的数：首字延迟（Time To First Token，TTFT，从提交到第一个 token 出来）、请求级平均每输出 token 耗时（Time Per Output Token，TPOT，即 `(T_end - T_first) / (N - 1)`）以及相邻两个输出 token 的步间瞬时间隔（Inter-Token Latency，ITL）。

<figure class="atlas-figure">
  <img src="/diagrams/inference/request-timeline.svg" alt="一次推理请求的时间线：提交后经排队与预填充产出首字（TTFT），随后进入解码步 1 到 N 直至结束，标出请求级平均 TPOT 与步间瞬时 ITL" />
  <figcaption>图 1　一次推理请求的时间线，拆出 TTFT、请求级平均 TPOT 与步间瞬时 ITL。</figcaption>
</figure>

**三件必须记住的事。** 一是 TTFT 由排队时间加预填充时间组成；排队时间约等于前面还积压多少 token 除以当前吞吐，所以首字慢先看积压量，而不是先看队列里有几个人——十个人各用一秒和一个用十秒，等的是同一个数；再看输入有多长，预填充随输入 token 数增长，两件事的修法完全不同。二是 TPOT 与 ITL 要分清：TPOT 衡量整条请求的平均出字速度，ITL 衡量相邻两步的瞬时抖动——分块预填充插入长请求分块时，整条请求的 TPOT 可能变化不大，但单步 ITL 会出尖刺；在权重读取占主导的小批区间内，每步读一遍权重由整批分摊，多进来一个请求只多读它自己那段 KV，所以批越大单步只是略长、不是成倍长，同一批里长短请求互相拖累也体现在这里。三是这些数必须分开测：只报平均延迟，等于把排队和模型速度混成一个数，任何优化都无法归因；线上至少要看 TTFT、TPOT 与 ITL 的 p50 和 p99。

引擎指标里它们各自独立（端口以实际部署为准）：

```bash
curl -s localhost:8000/metrics | grep -E 'time_to_first_token|time_per_output_token|inter_token_latency'
```

看到三个直方图：`vllm:time_to_first_token_seconds` 对应 TTFT，`vllm:time_per_output_token_seconds` 对应请求级 TPOT，`vllm:inter_token_latency_seconds` 对应步间 ITL。TTFT 涨而 TPOT/ITL 稳，多半是排队；一起涨，才轮到查 KV 与带宽——预填充和解码读的是同一份显存，带宽一紧，两边一起慢。

**代价与征兆。** 抢占（preemption）在 KV 不够时把请求换出、稍后重算，保住新请求的 TTFT，代价是被抢占请求白算一遍，征兆是抢占计数上升、p99 出尖刺。预填充-解码分离（PD 分离）把两类负载放到不同实例、各按瓶颈扩容，代价是 KV 要在实例间传输、部署复杂度上升，征兆是 KV 传输成了新瓶颈、PD 比例怎么调都不对。限流保住服务等级目标（Service Level Objective，SLO），代价是拒绝或排队，征兆是 429 变多、排队时长上升。分块预填充把长预填充切碎，避免它整段堵住解码，代价是每步多一次调度，块切得太碎时开销可观。

**容易走错的地方。** 只看平均延迟——平均值掩盖排队，p99 才是用户遇到的。把 TTFT 慢归因于模型慢——多数时候是排队或长输入。以为 PD 分离一定更快——低负载下它只是多了一次 KV 传输。只看峰值不看持续——尖刺多半是抢占，持续偏高则是到达率已经超过服务率，排队的量只增不减，那才是容量不够。

**一句话检验：用户说首字变慢，你用什么证据区分排队、预填充慢、KV 不足？** 一句话复述：TTFT 管什么时候能看到第一个字，TPOT 管后面出得匀不匀，两者的病因不同。下一站：一台机器装不下、也分摊不完时，只能把模型切开——先问通信，再问切法。

**延伸阅读。**

- [Sarathi-Serve（OSDI'24）](https://arxiv.org/abs/2403.02310) —— 问题定义与分块预填充机制；理解 TTFT 与 TPOT 的取舍时读前半。
- [Orca（OSDI'22）](https://www.usenix.org/conference/osdi22/presentation/yu) —— continuous batching 的出处，读 introduction 就够；想知道 iteration-level scheduling 从哪来。
- [DistServe（OSDI'24）](https://arxiv.org/abs/2401.09670) —— PD 分离的动机与代价；要判断该不该拆时读。
