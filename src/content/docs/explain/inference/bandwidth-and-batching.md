---
title: 第 3 站 带宽与批处理
description: 解码每步必读一遍全部权重；批处理把算术强度从 1 推向 B，工程上只追延迟红线内的有效吞吐。
stage: budding
sidebar:
  order: 3
---

:::note[核心结论]
解码每步必读一遍全部权重；批处理（batch=`B`）让 `B` 个请求共享这次读取，把算术强度从 `1` 推向 `B`，代价是单请求出字变慢，工程上只追服务等级目标（Service Level Objective，SLO）内的**有效吞吐（Goodput）**。
:::

## 批大小 B 把解码算术强度从 1 推向 B，直到 KV 读取追平权重

按 8B BF16（权重 `16 GB`，8K 上下文每请求 KV `1 GB`）与 H100（`3.35 TB/s`，拐点 `148 FLOP/byte`）算账：

```text
B=1 ：搬 16 GB 权重 + 1 GB KV = 17 GB → 下限 ≈ 5.1 ms，产 1 token，算术强度 ≈ 1
B=8 ：搬 16 GB 权重 + 8 GB KV = 24 GB → 下限 ≈ 7.2 ms，产 8 token，耗时仅增四成、吞吐涨约 5.7×（短上下文近 8×）
B=16：搬 16 GB 权重 + 16 GB KV = 32 GB → KV 读取正式追平权重；再加 B，KV 带宽与 148 算力拐点先后接管
```

`B=1→8` 时权重仍占大头且远低于 `148` 拐点，单步略慢一点就换来近 6 倍吞吐；越过 `B=16` 后 KV 搬运反超权重，吞吐增速放缓，每输出 token 耗时（Time Per Output Token，TPOT）明显抬头。

## 真实流量长短不一，靠连续批处理消除空槽、靠有效吞吐划定上限

静态批处理等最慢请求写完才放行，槽位大量空转。**连续批处理（Continuous Batching）**按步（iteration）动态进出、随时补位，消灭空泡；长输入预填充与解码交错见第 4 站。

<figure class="atlas-figure">
  <img src="/diagrams/inference/goodput-pareto.svg" alt="单卡吞吐与单请求 TPOT 的帕累托曲线：调大 batch 沿曲线向右上方移动并在 SLO 红线处截出最大 Goodput，量化与投机解码将整条曲线向左上外推" />
  <figcaption>图 1　调大 batch 是在同一条曲线上拿延迟换吞吐；超过 SLO 红线的吞吐对业务无效。</figcaption>
</figure>

图 1 点破两种提效的本质区别：**调大 batch** 只是沿现有曲线右滑，撞上 TPOT 红线就是单卡最大 **Goodput**。

想在不恶化延迟的前提下继续提吞吐，必须把整条曲线向左上外推：靠 **FP8 量化**减半搬运字节，或靠**投机解码（Speculative Decoding）**让小模型草拟几步、大模型一次搬权重并行验证多个 token——算术强度直接乘上命中步数，但接受率低于 `0.5` 时草稿开销会反噬收益。

## 现场同看运行批大小与 KV 水位，判断还能不能加压

直查引擎实时指标（端口按实际调整）：

```bash
curl -s localhost:8000/metrics | grep -E '^vllm:(num_requests_running|(kv|gpu)_cache_usage_perc)'
```

输出两项：`num_requests_running` 为当前批内请求数，`vllm:kv_cache_usage_perc`（vLLM v0.7+ / V1 由旧名 `gpu_cache_usage_perc` 更名）为 KV 占比。前者升、后者逼近 `1.0` 时，继续加压只会推高排队与尾延迟。

## 脱离延迟红线谈极限吞吐，线上一定用尾延迟买单

| 手段 | 曲线移动 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **调大 batch** | 沿曲线向右上滑 | TPOT 升高，易撞 KV 上限 | 越过 SLO 红线或触发抢占 |
| **FP8 量化** | 减半搬运，曲线向左上外推 | 精度折损，依赖 FP8 算子 | 任务掉点、长文先退化 |
| **投机解码** | 单次读权重验多步，向左上外推 | 草稿模型算力与显存开销 | 接受率 `< 0.5`，加速比倒退 |

:::caution[三个最容易踩的批处理误判]
- **脱离 SLO 追极限吞吐** → 越过红线的产出不算有效吞吐，用户已超时。
- **GPU 利用率高 = 健康** → 满带宽或排满队列都会拉高利用率，须同看 TPOT。
- **batch 越大越省钱** → 撞满 KV 会抢占重算，尾延迟暴涨、Goodput 反降。
:::

**一句话复述。** 批处理把单次读权重的固定搬运费摊给 B 个人，把算术强度推向拐点；在 SLO 红线内拿到的吞吐才叫有效吞吐。

**自检：压测 8B 模型（8K 上下文）时，把并发从 1 加到 8 总吞吐涨了近 6 倍，为什么从 32 加到 64 总吞吐只涨了一点，TPOT 却翻倍了？**

<details>
<summary>核对思路</summary>

并发 1→8 时总搬运仅从 17 GB 增至 24 GB，权重仍占主导且算术强度远低于 148，单步只略变慢；到 32→64 时每步需额外搬运 32～64 GB 的 KV 缓存（远超权重），且接近 KV 池 60 并发上限触发排队甚至抢占，多出来的请求全变成了单步耗时与等待。

</details>

下一站：[第 4 站 调度与延迟](/explain/inference/scheduling-and-latency/)——当长输入预填充和正在出字的解码挤在同一张卡上，看如何拆解并隔离“慢”。

**延伸阅读。**

- [Orca（OSDI'22）](https://www.usenix.org/conference/osdi22/presentation/yu) —— iteration 级连续批处理出处。
- [Jay Mody：Speculative Decoding](https://jaykmody.com/blog/speculative-sampling/) —— 接受率、草稿长度与加速比推导。
- [Sarathi-Serve（OSDI'24）](https://arxiv.org/abs/2403.02310) —— 吞吐-延迟权衡与长预填充阻塞，第 4 站继续展开。
