---
title: 第 4 站 调度与延迟
description: 首字慢看 TTFT，流式顿挫看 ITL p99；长预填充插队卡住同批解码，按痛点逐层引出分块预填充、PD 分离与并发限流。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
线上“变慢”须拆为首字延迟（Time To First Token，TTFT）、每输出 token 耗时（Time Per Output Token，TPOT）与步间延迟（Inter-Token Latency，ITL）。长预填充插队卡住同卡解码，按痛点逐层用分块预填充、预填充-解码分离与限流化解。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/request-timeline.svg" alt="单次请求时间线：排队与预填充出首字（TTFT），解码出后续 token，标出 TPOT 与 ITL" />
  <figcaption>图 1　请求时间线，拆出 TTFT、TPOT 与步间 ITL。</figcaption>
</figure>

## TTFT、TPOT、ITL 拆开了首字排队、平均出字与瞬时卡顿三段病因

| 指标 | 定义 | 主要被谁拖慢 |
| --- | --- | --- |
| **TTFT**（首字延迟） | 提交到首字产出 | 积压 token 总量与输入长度 |
| **TPOT**（平均每输出 token 耗时） | `(T_end − T_first) ÷ (N − 1)` | 解码带宽与批内并发 |
| **ITL**（步间瞬时延迟） | 相邻两输出 token 间隔 | 长预填充插队或抢占 |

一线排障记住两条：排队看**前面攒了多少待处理 token**，而非请求数；流式“一卡一卡”时平均 TPOT 往往正常，只有 **ITL p99** 能抓到被插队的那一下尖刺。

## 同卡混跑长预填充会卡住解码，逼出分块预填充与 PD 分离

延续前站 **8B 模型**，同批解码每步只需 `~6 ms` 丝滑出字；此时突进一条 **32K 上下文**请求，单次预填充吃满算力算几百毫秒，同卡解码全员停顿，ITL p99 炸裂。

反过来，若 60 GB KV 池被长输出占满，引擎触发**抢占（Preemption）**踢出半途请求稍后重算，算力白烧、尾延迟雪崩。按痛点深度，解法分三层递进：

1. **单实例削峰——分块预填充（Chunked Prefill）**：将 32K 输入切成如 2K 小块，每步捎带算一块混入解码 batch，把百毫秒卡顿摊成每步几毫秒微增。
2. **跨实例隔离——预填充-解码分离（Prefill-Decode Disaggregation，PD 分离）**：双侧服务等级目标（Service Level Objective，SLO）严苛时，拆出高算力 Prefill 池（如 H100）与高带宽 Decode 池（如第 1 站拐点仅 37、带宽 4.0 TB/s 的 H20），算完经高速网传 KV。
3. **入口兜底——并发限流**：到达率超最大有效吞吐（Goodput）时入口排队或返 429，防止打爆 KV 池引发连锁抢占。

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **分块预填充** | 切碎长输入，防整段阻塞 | 预填充略慢，过碎增调度开销 | 吞吐下滑、TPOT 抖动 |
| **PD 分离** | 算力与带宽池隔离、独立扩容 | 跨机传 KV 与配比难，低载亏本 | KV 传输瓶颈、配比失衡 |
| **并发限流** | 入口控载，守住 KV 与 SLO | 超额排队或拒单 | 429 增多、排队拉长 |
| **抢占** | KV 满时换出请求保首字 | 踢出重算、白烧算力 | 抢占飙升、尾延迟尖刺 |

## 现场分开拉取三项延迟计数，先判读排队还是带宽争抢

线上看板同看三项 **p50 与 p99**；单机直接拉分位桶与抢占计数（端口按实替换）：

```bash
curl -s localhost:8000/metrics | grep -E '^vllm:((time_to_first_token|time_per_output_token|inter_token_latency)_seconds_(bucket|count)|num_preemptions)'
```

`_bucket` 供 Prometheus `histogram_quantile` 算 p50/p99 分位数，`num_preemptions` 直接暴露因 KV 不足被踢出重算的累计次数。

- **TTFT 涨、TPOT / ITL 稳** → 排队积压或输入过长，查限流与队列深度。
- **三者齐涨或 ITL p99 独涨** → 插队、带宽争抢或抢占，查分块、KV 水位与抢占计数。

:::caution[四个最容易踩的延迟误判]
- **只看平均延迟** → 均值抹平排队与插队，p99 才是真实体感。
- **TTFT 慢 = 算得慢** → 多为积压 token 多或输入长，非单步算慢。
- **PD 分离一定更快** → 低载省不了排队，反增跨机 KV 传输。
- **尖刺当容量不足** → 瞬时尖刺多为插队或抢占；队列只增不减才缺容量。
:::

**一句话复述。** 首字慢查排队与预填充（TTFT），流式顿挫查插队与抢占（ITL）；单卡调不平双侧 SLO 时，先分块削峰、再做 PD 分离。

**自检：监控显示 TPOT p50 只有 12 ms，但前端用户频繁投诉流式输出“每隔几秒顿一下”，你该查哪两个引擎指标来锁定真凶？**

<details>
<summary>核对思路</summary>

平均值掩盖了瞬时阻塞。应立刻查 `inter_token_latency_seconds` 的 p99 分位数与引擎抢占计数（如 `num_preemptions`）：若 ITL p99 远高于 TPOT p50，多半是未开启分块预填充导致长请求插队，或 KV 打满引发抢占重算。

</details>

下一站：[第 5 站 并行与互联](/explain/inference/parallelism-and-interconnect/)——当模型从 8B 涨到 70B 甚至 671B，单卡和单机相继装不下时，看怎么按互联拓扑切模型。

**延伸阅读。**

- [Sarathi-Serve（OSDI'24）](https://arxiv.org/abs/2403.02310) —— 分块预填充与 TTFT/ITL 取舍，读前半。
- [Orca（OSDI'22）](https://www.usenix.org/conference/osdi22/presentation/yu) —— continuous batching 出处，读 introduction。
- [DistServe（OSDI'24）](https://arxiv.org/abs/2401.09670) —— PD 分离动机与代价，选型时读。
