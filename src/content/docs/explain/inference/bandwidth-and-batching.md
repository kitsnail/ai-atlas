---
title: 第 3 站 带宽与批处理
description: 解码每步都要读一遍全部权重；批处理让多个请求共享这次读取，代价是每个人的等待被拉长。
stage: budding
sidebar:
  order: 3
---

:::note[核心结论]
解码每步都要把全部权重从显存读一遍；**批处理让多个请求共享这次读取**，把每 token 权重读取成本按批大小摊薄，代价是单个请求的等待时间被拉长。
:::

## 批处理摊薄的是权重读取

解码一步读一遍权重，固定搬运成本在不同并发下的产出完全不同：

| 并发方式 | 每步权重读取 | 单步产出 | 每 token 摊到的权重读取 |
| --- | --- | --- | --- |
| **单请求** | 14 GB（7B FP16） | 1 个 token | 14 GB |
| **批 8 个** | 14 GB（同一份） | 8 个 token | 1.75 GB（降为 1/8） |

换成时间只差一道除法（以 H100 约 3.35 TB/s 显存带宽为例）：

```text
单步权重读取耗时 ≈ 14 GB ÷ 3.35 TB/s ≈ 4 ms
```

batch 从 1 加到 8，单步耗时仍在 `4 ms` 同一量级，产出却翻 8 倍。但 batch 再往上加，KV 读取会追平权重——每 token 512 KB、1K 上下文每请求约 0.5 GB，二十几个请求就追平 14 GB 权重，此后边际收益递减（但不是零）。

## 连续批处理与分块预填充

光靠把请求攒成一批还不够，真实流量长度参差不齐，需要两项调度配合：

- **连续批处理（continuous batching）**：按 iteration 调度，每生成一步就重新组 batch，谁完成谁离开、新请求随时补位。相比静态批处理等最慢请求跑完、其余槽位空转，显存和带宽利用率高得多。
- **分块预填充（chunked prefill）**：把长输入切块，和正在解码的请求混在同一个 iteration 里跑。否则一个 32K 的长预填充会把整批正在解码的请求堵住几百毫秒。

## 现场看当前批大小与 KV 水位

直接查引擎暴露的实时指标（端口以实际部署为准）：

```bash
curl -s localhost:8000/metrics | grep -E '^vllm:(num_requests_running|(kv|gpu)_cache_usage_perc)'
```

输出里 `num_requests_running` 是当前 batch 里的请求数，`vllm:kv_cache_usage_perc`（vLLM v0.7+ / V1 由旧名 `gpu_cache_usage_perc` 更名）是 KV 占用比例。前者升、后者逼近 `1.0` 时，吞吐已接近上限，继续加压只会推高尾延迟。

## 提吞吐的手段、代价与失效信号

| 手段 | 换来什么 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **增大 batch** | 单 token 成本下降、吞吐上升 | 单请求每输出 token 耗时（Time Per Output Token，TPOT）上升 | p95 / p99 随并发同步抬高 |
| **分块预填充** | 消除长输入对解码的整段阻塞 | 在首字延迟（Time To First Token，TTFT）与 TPOT 间取舍，块太小调度开销大 | TTFT 降了，但 TPOT 开始抖动 |
| **投机解码（speculative decoding）** | 小模型草拟、大模型一次验证，提高每步有效 token 数 | 额外草稿算力，依赖接受率（acceptance rate，经验上低于 0.5 收益很薄） | 加速比不升反降 |
| **前缀缓存** | 相同前缀只做一次预填充 | 查表开销与常驻显存占用 | 命中率低时收益为零 |

:::caution[三个最容易踩的批处理误判]
- **吞吐和延迟可以同时最优** → 在 batch size 上两者反向：batch 越大吞吐越高，单请求延迟越差。
- **GPU 利用率高 = 服务健康** → 高利用率可能只是队列已经排满。
- **batch 越大越好** → 超过 KV 容量会触发抢占，被抢占的请求重算，尾延迟直接爆炸。
:::

**自检：为什么增大 batch 能降低每 token 成本，却让单个用户觉得更慢？**  
下一站：[第 4 站 调度与延迟](/explain/inference/scheduling-and-latency/)——分摊越多，排队和打断越难避免，看如何把“慢”拆开测量。

**延伸阅读。**

- [Orca（OSDI'22）](https://www.usenix.org/conference/osdi22/presentation/yu) —— iteration 级连续批处理的出处；确认 continuous 相对 static 改了什么，读 introduction 就够。
- [Jay Mody：Speculative Decoding](https://jaykmody.com/blog/speculative-sampling/) —— 从接受率和草稿长度推出加速比；判断投机解码值不值得上时读。
- [Sarathi-Serve（OSDI'24）](https://arxiv.org/abs/2403.02310) —— 长预填充如何阻塞解码、分块预填充怎么解；第 4 站会再用到它。
