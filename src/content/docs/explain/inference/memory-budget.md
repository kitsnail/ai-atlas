---
title: 第 2 站 显存预算
description: KV 缓存随上下文线性增长；用可用显存除以每请求占用，并发上限就出来了，而且能算给别人看。
stage: seedling
sidebar:
  order: 2
---

**你在半山腰。** 上一站说装不下，这一站把它算成一个数：给定模型和上下文，显存最多能同时服务几个人。

<figure class="atlas-figure">
  <img src="/diagrams/inference/memory-budget.svg" alt="单卡 80 GB 显存空间切分条，展示 7B FP16 下固定权重、激活预留、分页碎片与约 60 GB 的 KV 缓存可用池" />
  <figcaption>图 1　单卡 80 GB 显存切分：扣除权重、激活与碎片后，剩余的 KV 缓存可用池决定并发上限。</figcaption>
</figure>

**三件必须记住的事。** 一是每 token 的 KV 缓存是一道乘法：2 × 层数 × KV 头数 × 每个头的维度 × 每参数字节数，2 是 K 和 V 两份；以无分组多头注意力（MHA，如 Llama-2-7B 架构参数：32 层、hidden 4096、32 个 KV 头、head_dim 128、FP16 每数 2 字节）外推到 8K 序列为例，代进去是 2 × 32 × 32 × 128 × 2 = 524 288 字节，每 token 512 KB，乘 8192 即每请求约 4 GB——这是无分组 MHA 的上界。二是可用显存要一项项扣：总显存减权重、减激活与框架开销、减碎片；7B 的 FP16 权重是 14 GB，80 GB 卡上再留 5 GB 给激活和开销，扣掉碎片按 60 GB 估算。三是并发是一道除法：60 GB 除以 4 GB 约 15 个并发；分母用平均上下文估容量，用最大上下文估安全边界。现代主流模型普遍采用分组查询注意力（Grouped-Query Attention，GQA，如 4 或 8 个 KV 头），同长度下 KV 按头数比缩小 4～8 倍（仅约 0.5～1 GB），同样 60 GB 并发直接翻 4～8 倍；多头潜在注意力（Multi-head Latent Attention，MLA）把 KV 压到低维潜在空间，压缩更狠，代价是实现复杂。

上线前用空卡把公式代回机器上的数：

```bash
nvidia-smi --query-gpu=memory.total,memory.used,memory.free --format=csv
```

注意时机：该算式只用于**空卡上线前**做容量测算。vLLM、SGLang 启动后会按 `gpu_memory_utilization`（默认 `0.9`）一次性预分配整块 KV 缓存池，因此服务运行中 `nvidia-smi` 的 `memory.free` 只剩约 10% 预留余量，不能拿运行时的 `free` 当可用 KV 池；运行中看余量应查引擎指标 `vllm:kv_cache_usage_perc`。

**代价与征兆。** 量化把权重从 FP16 的 16 bit 压到 4 bit，权重显存就成了原来的四分之一，代价是精度和 kernel 支持，征兆是特定任务质量下降、长上下文先退化。PagedAttention 用分页管理 KV，碎片从六到八成降到几个百分点，代价是页表查找和间接寻址，征兆是 block 利用率低时收益变小。前缀缓存让相同前缀的 KV 只存一份，代价是命中率低时白占显存，征兆是显存被占了、命中率却上不去。KV 缓存卸载（offload）把冷 KV 放到 CPU 或远端，代价是 PCIe/NVLink 带宽，征兆是每个输出 token 的耗时（Time Per Output Token，TPOT）上升、链路流量高。

**容易走错的地方。** 用参数量乘 2 字节估显存，忘了 KV——7B 权重 14 GB，8K 上下文时每个请求的 KV 就有 4 GB，并发一多 KV 才是大头。认为上下文越长越好——KV 随上下文线性涨，并发就线性跌。把多实例 GPU（Multi-Instance GPU，MIG）当免费扩容——显存和带宽按比例切，单片的并发上限也跟着缩。

**一句话检验：7B、FP16、8K 上下文、单卡 80 GB，并发上限大概多少，你怎么算的？** 一句话复述：并发等于可用显存除以每 token KV 乘上下文，KV 是这道除法里最容易被忘掉的一项。下一站假设显存够用，看为什么 batch 越大每个 token 越便宜。

**延伸阅读。**

- [vLLM：Efficient Memory Management for LLM Serving with PagedAttention](https://blog.vllm.ai/2023/06/20/vllm.html) —— 量化分析 KV 缓存为什么会浪费六到八成，以及分页怎么把它收回来；这一站最硬的一份证据。
- [Llama 2 论文](https://arxiv.org/abs/2307.09288) —— 32 层、32 个 KV 头、head_dim 128 的出处；套公式时需要这些常数。
- [Databricks：LLM Inference Performance Engineering](https://www.databricks.com/blog/llm-inference-performance-engineering-best-practices) —— 把 TTFT、TPOT 和容量估算写成可操作的步骤；要给部署单下并发结论时读。
