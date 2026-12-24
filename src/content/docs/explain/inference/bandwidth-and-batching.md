---
title: 第 3 站 带宽与批处理
description: 解码每步都要读一遍全部权重；批处理让多个请求共享这次读取，代价是每个人的等待被拉长。
stage: seedling
sidebar:
  order: 3
---

**你在山腰的岔路口。** 上一站算出能装下十几个并发，这一站回答：为什么装得下就该一起跑，以及一起跑的代价。

解码一步都要读一遍权重，固定成本在不同并发下的产出不同：

| 并发方式 | 固定读取成本 | 单步产出 |
| --- | --- | --- |
| 单请求 | 读 14 GB | 出 1 个 token |
| 批 8 个 | 读 14 GB | 出 8 个 token |

**三件必须记住的事。** 一是解码每步的成本主要由权重读取决定：batch 从 1 加到 8，读的还是那 14 GB（7B 参数 × 2 字节/参数，FP16），产出却翻八倍，每 token 摊到的权重读取降到八分之一。换成时间只差一道除法：14 GB 除以显存带宽（H100 约 3.35 TB/s）是一步约 4 毫秒，batch 加到 8 也还是这个量级；batch 再大，KV 读取开始占大头——每 token 512 KB，1K 上下文一个请求约 0.5 GB，二十几个请求就追平 14 GB——边际收益递减，但不是零。二是连续批处理按 iteration 调度，每一步重新组 batch，谁完成谁出去，新请求随时进来，不等整批结束；静态批处理要等最慢的那个请求跑完，其余 GPU 空转。三是分块预填充把长预填充切块，和正在解码的请求混在同一个 iteration 里跑；否则一个 32K 的预填充会让所有解码请求停住几百毫秒。

批当前有多少人，直接看引擎指标（端口以实际部署为准）：

```bash
curl -s localhost:8000/metrics | grep -E 'num_requests_running|(kv|gpu)_cache_usage_perc'
```

看到 `num_requests_running` 是当前 batch 里的请求数，`vllm:kv_cache_usage_perc`（vLLM v0.7+ / V1 引擎已由旧名 `vllm:gpu_cache_usage_perc` 更名）是 KV 占用比例。前者升、后者逼近 1 时，吞吐已接近上限，再往上加压只会推高尾延迟。

**代价与征兆。** 批处理让吞吐升、单请求 TPOT 升，征兆是 p95/p99 随并发一起抬高。分块预填充在首字延迟（Time To First Token，TTFT）与每 token 输出时间（Time Per Output Token，TPOT）之间取舍，块太小调度开销大，块太大解码被拖，征兆是 TTFT 降了、TPOT 开始抖。投机解码（speculative decoding）用小模型草拟几个 token、大模型一次验证，提高每步的有效 token 数，代价是草稿算力和接受率（acceptance rate），经验上低于 0.5 收益就很薄，征兆是加速比不升反降。前缀缓存让相同前缀只做一次预填充，代价是查表和显存，命中率低时收益为零。

**容易走错的地方。** 以为吞吐和延迟可以同时最优——在 batch size 上它们反向：batch 越大，吞吐涨，单请求延迟越差。把 GPU 利用率高当服务健康——高利用率可能只是队列排满了。以为 batch 越大越好——超过 KV 容量会触发抢占，被抢占的请求要重算，尾延迟爆炸。

**一句话检验：为什么增大 batch 能降低每 token 成本，却让单个用户觉得更慢？** 一句话复述：解码的成本是读一遍权重，批处理是分摊，代价是每个人的等待被拉长。下一站：分摊得越多，排队和打断越难避免，调度要决定谁先上、谁让路。

**延伸阅读。**

- [Orca（OSDI'22）](https://www.usenix.org/conference/osdi22/presentation/yu) —— iteration 级连续批处理的出处；想确认 continuous 相对 static 改了什么，读 introduction 就够。
- [Jay Mody：Speculative Decoding](https://jaykmody.com/blog/speculative-sampling/) —— 从接受率和草稿长度推出加速比；判断投机解码值不值得上时读。
- [Sarathi-Serve（OSDI'24）](https://arxiv.org/abs/2403.02310) —— 长预填充如何阻塞解码、分块预填充怎么解；第 4 站会再用到它。
