---
title: 第 2 站 显存预算
description: 权重与 CUDA Graph 只占一次，KV 缓存随并发和上下文线性增长；用可用 KV 池除以单请求占用，并发上限就能算清。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
给定模型和上下文长度，单卡最大并发是一道除法：**可用 KV 池 ÷ 单请求 KV**。权重与 CUDA Graph 只扣一次，键值缓存（Key-Value Cache，KV 缓存）按请求数和长度线性累加，真正吃满显存的是 KV。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/memory-budget.svg" alt="80 GB 单卡显存切分：8B BF16 GQA 的 16 GB 权重、3 GB 激活与 CUDA Graph、1 GB 分页余量与 60 GB 可用 KV 池" />
  <figcaption>图 1　单卡 80 GB 显存切分（8B BF16 GQA）：扣掉权重、CUDA Graph 与分页余量，余下 60 GB 可用 KV 池决定并发上限。</figcaption>
</figure>

## 并发上限等于可用 KV 池除以单请求 KV

把显存拆成固定底账与动态 KV 池，三步心算上限：

```text
1. 单 token KV = 2(K/V) × 层数 × KV 头数 × head_dim × 精度字节数
2. 可用 KV 池  = 总显存 − 权重 − 激活与 CUDA Graph 预留 − 分页余量
3. 并发上限    = 可用 KV 池 ÷ (单 token KV × 上下文长度)
```

vLLM、SGLang 为消除内核启动开销，捕获 CUDA Graph 会固定吃掉 1～3 GB 显存，按极限卡容规划若漏算就会启动 OOM。

以主流分组查询注意力（Grouped-Query Attention，GQA）8B BF16（如 Llama-3.1-8B / Qwen3-8B：32 层、8 个 KV 头、head_dim 128、每元素 2 字节）为例：

- **单 token KV**：`2 × 32 × 8 × 128 × 2 = 128 KiB`（早年无分组多头注意力 Multi-Head Attention，MHA 32 头为 `512 KiB`，GQA 直接省 4 倍）。
- **可用 KV 池**：80 GB 整卡扣掉 `16 GB` 权重、`~3 GB` 激活与 CUDA Graph、`~1 GB` 分页余量，物理上限约 **`60 GB`**（若按引擎默认 `0.9` 水位预留 `8 GB` 安全垫，实分约 `52 GB`）。
- **并发上限**：**8K 日常上下文**占 `1 GB/请求`，可撑 **`60 ÷ 1 = 60` 并发**；**32K 长思维链（Reasoning）/ Agent** 占 `4 GB/请求`，并发骤降至 **`15`**——长输出久占 KV 池不释放，是现代推理最隐蔽的容量杀手。

**多头潜在注意力（Multi-head Latent Attention，MLA）**把 KV 压进低维潜在向量，按「层数 × 潜在向量维 × 精度字节数」计（无需乘 2），如 DeepSeek-R1 61 层 × 576 维在 BF16 下每 token 仅约 `70 KB`（8 位浮点 FP8 下约 `35 KB`），比 8B GQA 还小近一半，撑起超大模型的长上下文并发。

## 服务启动后看引擎 KV 水位，看 nvidia-smi 会被预分配骗过

上线前先查空卡，确认公式起点：

```bash
nvidia-smi --query-gpu=memory.total,memory.used,memory.free --format=csv
```

`memory.used` 接近 `0 MiB` 时用 `memory.total` 当起点；已有常驻进程占卡则改用 `memory.free`。

服务启动后，**不能再用 `nvidia-smi` 的 `memory.free` 当剩余 KV**——vLLM、SGLang 按 `gpu_memory_utilization`（默认 `0.9`）一次预分配整块 KV 池，`memory.free` 只剩约 10%。真实水位查引擎指标（端口按实际调整）：

```bash
curl -s localhost:8000/metrics | grep -E '^vllm:(kv|gpu)_cache_usage_perc'
```

输出形如 `vllm:kv_cache_usage_perc 0.85`（vLLM 旧版为 `gpu_cache_usage_perc`）；逼近 `1.0` 说明 KV 池将满，再加并发会排队或抢占。

## 砍显存要么压权重与 KV 体积，要么拿命中率和带宽去换

60 GB 池仍不够时，只能压体积或省重复：用 FP8 / INT4 量化压权重与 KV，靠 PagedAttention 消除 60%～80% 连续预留碎片；或用**前缀缓存（Prefix Caching）**让多轮对话与 Agent 共享系统提示词前缀，同一份 KV 只算存一次，高命中时同省显存与首字算力。

再不够就只能把冷 KV 卸载到主机内存或远端，代价是吃 PCIe / 网络带宽、拉高每输出 token 耗时：

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **量化** | 权重压至 1/2～1/4，FP8 KV 减半 | 精度损失、依赖专用 kernel | 复杂推理掉点、长上下文先退化 |
| **PagedAttention** | 连续碎片从 60%～80% 降至个位数 | 页表查找与间接寻址开销 | block 利用率低时收益收窄 |
| **前缀缓存** | 共享提示词前缀，省显存与首字算力 | 低命中时白占池且增维护开销 | 缓存占满但命中率持续走低 |
| **KV 卸载（offload）** | 冷 KV 迁往主机内存或远端 | 吃 PCIe / 网络带宽 | 每输出 token 耗时上升、链路打满 |

:::caution[三个最容易踩的显存误判]
- **只用「参数量 × 2 字节」估显存** → 漏了 CUDA Graph 与 KV。8B 权重 16 GB，32K 单请求 KV 就占 4 GB，高并发时 KV 才是大头。
- **上下文窗口开得越大越好** → KV 随长度线性涨，8K→32K 并发从 60 跌到 15，长思维链还会久占 KV 池不释放。
- **把多实例 GPU（Multi-Instance GPU，[MIG](/explain/gpu/partitioning/)）当免费扩容** → 显存与带宽按片切分，单片并发上限同比例缩水。
:::

**一句话复述。** 权重和 CUDA Graph 一次性扣死底账，KV 缓存随并发与上下文线性吃满余粮；算并发就是拿可用 KV 池做一次除法。

**自检：把上面的 8B GQA 模型开启 FP8 KV 缓存量化（每元素 1 字节），32K 长思维链下的单卡并发上限会变成多少？**

<details>
<summary>核对思路</summary>

KV 从 BF16（2 字节）切成 FP8（1 字节），单 token KV 从 128 KiB 减半为 64 KiB，32K 单请求 KV 从 4 GB 降为 2 GB；60 GB 可用池并发上限从 15 翻倍至约 30（需关注长上下文精度退化）。

</details>

下一站：[第 3 站 带宽与批处理](/explain/inference/bandwidth-and-batching/)——显存装下 60 个并发后，看批处理如何把算术强度推离带宽墙。

**延伸阅读。**

- [vLLM：Efficient Memory Management for LLM Serving with PagedAttention](https://blog.vllm.ai/2023/06/20/vllm.html) —— 量化分析 KV 为何浪费六到八成，以及分页如何回收碎片。
- [The Llama 3 Herd of Models](https://arxiv.org/abs/2407.21783) —— 8B GQA 的 32 层、8 个 KV 头、head_dim 128 常数出处。
- [Databricks：LLM Inference Performance Engineering](https://www.databricks.com/blog/llm-inference-performance-engineering-best-practices) —— 容量估算与延迟拆解的实操指南。
