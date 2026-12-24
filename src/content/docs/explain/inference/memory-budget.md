---
title: 第 2 站 显存预算
description: KV 缓存随上下文线性增长；用可用显存除以每请求占用，并发上限就出来了，而且能算给别人看。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
给定模型和上下文长度，单卡最大并发是一道除法：**可用 KV 缓存池 ÷ 单请求 KV 占用**。权重只占一次，键值缓存（KV cache）按请求数和长度线性叠加，高并发下真正吃满显存的是 KV。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/memory-budget.svg" alt="单卡 80 GB 显存空间切分条，展示 7B FP16 下固定权重、激活预留、分页碎片与约 60 GB 的 KV 缓存可用池" />
  <figcaption>图 1　单卡 80 GB 显存切分：扣除权重、激活与碎片后，剩余的 KV 缓存可用池决定并发上限。</figcaption>
</figure>

## 显存并发上限是一道除法

把显存拆成两笔账：固定的权重与开销，以及按并发消耗的 KV 缓存池。三步就能心算出上限：

```text
1. 单 token KV = 2(K/V) × 层数 × KV 头数 × head_dim × 精度字节数
2. 可用 KV 池  = 总显存 − 权重 − 激活与框架开销 − 碎片
3. 并发上限    = 可用 KV 池 ÷ (单 token KV × 上下文长度)
```

以无分组多头注意力（Multi-Head Attention，MHA，如 Llama-2-7B：32 层、32 KV 头、head_dim 128、FP16 每参数 2 字节）外推到 8K 上下文为例：

- **单请求 KV**：`2 × 32 × 32 × 128 × 2 = 512 KB/token`，乘 `8192` 约 **4 GB / 请求**（MHA 上界）。
- **可用 KV 池**：80 GB 卡扣掉 7B FP16 权重（14 GB）、激活与开销（~5 GB）及碎片，余约 **60 GB**。
- **并发上限**：`60 GB ÷ 4 GB ≈ 15` 并发。日常容量代入**平均上下文**，防 OOM 安全边界代入**最大上下文**。

现代主流模型普遍用**分组查询注意力（Grouped-Query Attention，GQA）**（仅 4 或 8 个 KV 头），同长度下 KV 缩小 4～8 倍（约 0.5～1 GB），60 GB 池的并发直接翻到 **60～120**。**多头潜在注意力（Multi-head Latent Attention，MLA）**把 KV 压到低维潜在空间，压缩更狠，代价是实现复杂。

## 上线前看空卡，运行中看引擎指标

上线前先确认空卡实际显存，再代回公式测算：

```bash
nvidia-smi --query-gpu=memory.total,memory.used,memory.free --format=csv
```

确认 `memory.used` 接近 `0 MiB` 时，把 `memory.total` 当公式起点；若已有常驻进程占卡，起点改用 `memory.free`。

服务跑起来后，**不能再拿 `nvidia-smi` 的 `memory.free` 当剩余 KV 容量**——vLLM、SGLang 启动时会按 `gpu_memory_utilization`（默认 `0.9`）一次性预分配整块 KV 池，`memory.free` 只剩约 10% 预留。运行中看真实余量，查引擎指标（端口以实际部署为准）：

```bash
curl -s localhost:8000/metrics | grep -E '^vllm:(kv|gpu)_cache_usage_perc'
```

输出形如 `vllm:kv_cache_usage_perc 0.85`（vLLM 旧版为 `gpu_cache_usage_perc`）；数值持续逼近 `1.0` 说明 KV 池快满，再加并发就会排队或触发抢占。

## 省显存的四种手段与代价

显存不够时，优化手段分别砍在“权重”或“KV”两项上，各有代价和失效信号：

| 手段 | 省什么 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **量化** | 权重量化（FP16 → 4-bit）压到 1/4；KV 量化（如 FP8）把 KV 减半 | 精度损失、依赖专用 kernel | 特定任务质量掉点、长上下文先退化 |
| **PagedAttention** | KV 碎片从 60%～80% 降至个位数 | 页表查找与间接寻址开销 | block 利用率低时收益变小 |
| **前缀缓存** | 相同前缀 KV 只存一份 | 命中率低时白占显存 | 显存被占，命中率上不去 |
| **KV 卸载（offload）** | 冷 KV 移至 CPU 或远端 | 吃 PCIe / NVLink 带宽 | 每输出 token 耗时（Time Per Output Token，TPOT）上升、链路流量高 |

:::caution[三个最容易踩的显存误判]
- **只用「参数量 × 2 字节」估显存** → 忘了 KV。7B 权重 14 GB，8K 下单个 MHA 请求 KV 就 4 GB，高并发时 KV 才是大头。
- **把上下文窗口设得越大越好** → KV 随长度线性涨，并发上限线性跌。
- **把多实例 GPU（Multi-Instance GPU，MIG）当免费扩容** → 显存与带宽按片切分，单片并发上限同比例缩水。
:::

**自检：7B、FP16、8K 上下文、单卡 80 GB，并发上限大概多少，你怎么算的？**  
下一站：[第 3 站 带宽与批处理](/explain/inference/bandwidth-and-batching/)——假设显存装得下，看为什么 batch 越大每 token 越便宜。

**延伸阅读。**

- [vLLM：Efficient Memory Management for LLM Serving with PagedAttention](https://blog.vllm.ai/2023/06/20/vllm.html) —— 量化分析 KV 缓存为什么会浪费六到八成，以及分页怎么把它收回来。
- [Llama 2 论文](https://arxiv.org/abs/2307.09288) —— 32 层、32 个 KV 头、head_dim 128 的出处；套公式时核对这些常数。
- [Databricks：LLM Inference Performance Engineering](https://www.databricks.com/blog/llm-inference-performance-engineering-best-practices) —— 把 TTFT、TPOT 和容量估算写成可操作步骤；给部署单下并发结论时读。
