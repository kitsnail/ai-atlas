---
title: 附录 三条路线与术语速查
description: 按问题而不是按顺序读——部署、排障、选型三条路线各经过哪几站，以及会挡路的术语。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着具体问题来，按下面三条路线直跳对应站点；三条都不像，再从头读完六站（20–30 分钟）。

## 路线 A　我要部署一个模型

产出是一张能写进部署单的结论：大概几个并发、单机还是多机、平台怎么接。

1. **[第 1 站 三个矛盾的物理来源](/explain/inference/three-constraints/)**：只看「预填充吃算力，解码吃带宽」，确认两个阶段的瓶颈不同。
2. **[第 2 站 显存预算](/explain/inference/memory-budget/)**：读完整站，把并发除法公式代自己的模型算一遍。
3. **[第 5 站 并行与互联](/explain/inference/parallelism-and-interconnect/)**：看前两节和拓扑检查命令，定单机 TP 还是跨机 PP。
4. **[第 6 站 平台与运维](/explain/inference/platform-and-operations/)**：看「平台能力的代价与失效信号」，确认冷启动和路由怎么配。

不看：第 3、4 站的调度推导；需要向别人解释延迟取舍时再回来。

## 路线 B　线上变慢了

产出是先定位到层，再决定调哪个参数，而不是先加卡。

1. **[第 4 站 调度与延迟](/explain/inference/scheduling-and-latency/)**：先分清是 TTFT、TPOT 还是 ITL 慢。
2. **[第 3 站 带宽与批处理](/explain/inference/bandwidth-and-batching/)**：如果 TPOT 慢，查当前 batch 大小与 KV 水位。
3. **[第 2 站 显存预算](/explain/inference/memory-budget/)**：如果 KV 逼近 `1.0`，回来核对并发除法与省显存手段。
4. **[第 6 站 平台与运维](/explain/inference/platform-and-operations/)**：按「五层分工与排障对照」逐层取证，确认卡在哪一层。

不看：第 1 站；除非你要向上解释物理原因。

## 路线 C　要做选型或汇报

产出是一张取舍表，每个选项都有代价和失效信号。

1. **[第 2 站](/explain/inference/memory-budget/)、[第 3 站](/explain/inference/bandwidth-and-batching/)、[第 4 站](/explain/inference/scheduling-and-latency/)**：直接看每站的「手段与代价」对照表，那就是现成的取舍表。
2. **[第 5 站 并行与互联](/explain/inference/parallelism-and-interconnect/)**：看规模边界，什么规模下切法必须从 TP 换到 PP。
3. **[第 6 站 平台与运维](/explain/inference/platform-and-operations/)**：看运维成本，扩缩容冷启动与多租户限流的代价。

不看：公式推导、实验数据和 benchmark 对比。

## 术语速查

只收正文出现过、且第一次遇到会挡路的词；能用一句话说清的，不写第二句。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| 预填充（prefill） | 把整段输入一次算完，吃算力 | [1](/explain/inference/three-constraints/) |
| 解码（decode） | 每步只生成一个 token，吃带宽 | [1](/explain/inference/three-constraints/) |
| 算术强度 | 每读一字节做多少次浮点运算 | [1](/explain/inference/three-constraints/) |
| KV 缓存 | 已算过的键值，避免重算 | [1](/explain/inference/three-constraints/) |
| PagedAttention | 把 KV 按页管理，减少碎片 | [2](/explain/inference/memory-budget/) |
| GQA | 多个查询头共享一组 KV 头 | [2](/explain/inference/memory-budget/) |
| MLA | 把 KV 压到低维潜在空间 | [2](/explain/inference/memory-budget/) |
| 前缀缓存 | 相同前缀的 KV 只算一次 | [2](/explain/inference/memory-budget/) |
| KV 卸载 | 冷 KV 放到 CPU 或远端 | [2](/explain/inference/memory-budget/) |
| MIG | 把一张 GPU 切成多个隔离实例 | [2](/explain/inference/memory-budget/) |
| 连续批处理 | 每步重组 batch，谁完成谁走 | [3](/explain/inference/bandwidth-and-batching/) |
| 分块预填充 | 长输入切块，和解码混跑 | [3](/explain/inference/bandwidth-and-batching/) |
| 投机解码 | 小模型草拟，大模型验证 | [3](/explain/inference/bandwidth-and-batching/) |
| 接受率 | 草拟的 token 被采纳的比例 | [3](/explain/inference/bandwidth-and-batching/) |
| TTFT | 从提交到第一个字的时间 | [4](/explain/inference/scheduling-and-latency/) |
| TPOT | 请求级平均每输出 token 耗时 | [4](/explain/inference/scheduling-and-latency/) |
| ITL | 相邻两个输出 token 的步间瞬时间隔 | [4](/explain/inference/scheduling-and-latency/) |
| 抢占 | KV 不够时换出请求、稍后重算 | [4](/explain/inference/scheduling-and-latency/) |
| PD 分离 | 预填充和解码分到不同实例 | [4](/explain/inference/scheduling-and-latency/) |
| TP | 按层内矩阵切，每层 2 次 all-reduce（L 层共 2L 次） | [5](/explain/inference/parallelism-and-interconnect/) |
| PP | 按层切到多机，边界传激活 | [5](/explain/inference/parallelism-and-interconnect/) |
| EP | MoE 的专家分到不同卡 | [5](/explain/inference/parallelism-and-interconnect/) |
| all-reduce | 所有卡求和后广播结果 | [5](/explain/inference/parallelism-and-interconnect/) |
| 气泡 | 流水线填充和排空时的空转 | [5](/explain/inference/parallelism-and-interconnect/) |
| gang scheduling | 整组 Pod 一起调度，避免半组占卡 | [6](/explain/inference/platform-and-operations/) |
| DRA | 按设备属性申请 GPU 的机制 | [6](/explain/inference/platform-and-operations/) |
| EPP | 按 KV 等指标选后端的路由器 | [6](/explain/inference/platform-and-operations/) |
| DCGM | NVIDIA 的 GPU 指标采集组件 | [6](/explain/inference/platform-and-operations/) |
