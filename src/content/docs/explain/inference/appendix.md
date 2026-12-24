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

1. **[第 1 站 三个矛盾的物理来源](/explain/inference/three-constraints/)**：看「预填充吃算力，解码吃显存带宽」及三卡拐点表，认清手里卡的脾气。
2. **[第 2 站 显存预算](/explain/inference/memory-budget/)**：读完整站，代入 8B/70B 的 GQA 或 MLA 参数、扣掉权重与 CUDA Graph，算出日常与长思维链并发上限。
3. **[第 5 站 并行与互联](/explain/inference/parallelism-and-interconnect/)**：对照「破单卡 80 GB 墙靠机内 NVLink 切 TP，出域就会撞上带宽断崖」「破单机 640 GB 墙才跨机切模型，稠密走 PP、MoE 主力走 EP」并跑 `nvidia-smi topo -m`，定多副本 DP、机内 TP 还是跨机 EP/PP。
4. **[第 6 站 平台与运维](/explain/inference/platform-and-operations/)**：看「推理上 Kubernetes 最常死在整组准入、百 GB 冷启动与流式断连三道关」，配齐 `startupProbe`、优雅排空与按 KV 扩缩容。

不看：第 3、4 站的调度推导；需要向别人解释延迟取舍时再回来。

## 路线 B　线上变慢了

产出是先定位到层，再决定调哪个参数，而不是先加卡。

1. **[第 4 站 调度与延迟](/explain/inference/scheduling-and-latency/)**：按「现场分开拉取三项延迟计数，先判读排队还是带宽争抢」拉三项延迟指标，分清 TTFT 排队慢、TPOT 整体慢还是 ITL p99 流式顿挫。
2. **[第 3 站 带宽与批处理](/explain/inference/bandwidth-and-batching/)**：按「现场同看运行批大小与 KV 水位，判断还能不能加压」同查两项指标，判断是否越过 Goodput 红线或 KV 将满。
3. **[第 2 站 显存预算](/explain/inference/memory-budget/)**：若 KV 逼近 `1.0`（尤其有 32K 长输出霸池），回看「砍显存要么压权重与 KV 体积，要么拿命中率和带宽去换」，核对压显存或前缀缓存手段。
4. **[第 6 站 平台与运维](/explain/inference/platform-and-operations/)**：按「在线请求只走数据面三层，控制面与观测面在旁路兜底」的五层分工表与两条 `kubectl` 命令，逐层排除网关路由、探针重启或节点链路故障。

不看：第 1 站；除非你要向上解释物理原因。

## 路线 C　要做选型或汇报

产出是一张取舍表，每个选项都有代价和失效信号。

1. **[第 1 站 三个矛盾的物理来源](/explain/inference/three-constraints/)**：拿「预填充吃算力，解码吃显存带宽」的屋顶线拐点表，解释为什么不同卡适合 Prefill 或 Decode。
2. **[第 2 站](/explain/inference/memory-budget/)、[第 3 站](/explain/inference/bandwidth-and-batching/)、[第 4 站](/explain/inference/scheduling-and-latency/)**：直引三张手段代价与失效信号表——「砍显存要么压权重与 KV 体积，要么拿命中率和带宽去换」（量化/前缀缓存）、「脱离延迟红线谈极限吞吐，线上一定用尾延迟买单」（FP8/投机解码外推 Goodput 曲线）、「同卡混跑长预填充会卡住解码，逼出分块预填充与 PD 分离」（分块预填充 vs PD 分离）。
3. **[第 5 站 并行与互联](/explain/inference/parallelism-and-interconnect/)、[第 6 站 平台与运维](/explain/inference/platform-and-operations/)**：引「破单机 640 GB 墙才跨机切模型，稠密走 PP、MoE 主力走 EP」的 DP/TP/PP/EP 拓扑边界表，与「每项平台兜底机制都带新单点，指标断链就会静默退化」的平台兜底代价表，讲清跨机通信税与冷启动运维成本。

不看：公式推导、实验数据和 benchmark 对比。

## 术语速查

只收正文出现过、且第一次遇到会挡路的词；能用一句话说清的，不写第二句。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| 预填充（Prefill） | 把整段输入一次算完，吃算力 | [1](/explain/inference/three-constraints/) |
| 解码（Decode） | 每步只生成一个 token，吃显存带宽 | [1](/explain/inference/three-constraints/) |
| 算术强度 | 每读一字节做多少次浮点运算 | [1](/explain/inference/three-constraints/) |
| 屋顶线拐点 | 稠密算力除以显存带宽，区分带宽区与算力区 | [1](/explain/inference/three-constraints/) |
| KV 缓存 | 已算过的键值，避免重算 | [1](/explain/inference/three-constraints/) |
| CUDA Graph | 引擎捕获计算图，固定占 1～3 GB 显存 | [2](/explain/inference/memory-budget/) |
| PagedAttention | 把 KV 按页管理，消除连续预留碎片 | [2](/explain/inference/memory-budget/) |
| GQA | 多查询头共享一组 KV 头，成倍压缩 KV 占用 | [2](/explain/inference/memory-budget/) |
| MLA | 把 KV 压进低维潜在向量，撑起超大模长上下文并发 | [2](/explain/inference/memory-budget/) |
| 前缀缓存 | 共享相同提示词前缀的 KV，同省显存与首字算力 | [2](/explain/inference/memory-budget/) |
| KV 卸载 | 冷 KV 迁往主机内存或远端，拿带宽换容量 | [2](/explain/inference/memory-budget/) |
| MIG | 把一张 GPU 切成多个隔离实例 | [2](/explain/inference/memory-budget/) |
| 连续批处理 | 按步动态进出重组 batch，消除槽位空转 | [3](/explain/inference/bandwidth-and-batching/) |
| 有效吞吐（Goodput） | 在 SLO 延迟红线内拿到的有效产出吞吐 | [3](/explain/inference/bandwidth-and-batching/) |
| 投机解码 | 小模型草拟多步、大模型一次读权重并行验证 | [3](/explain/inference/bandwidth-and-batching/) |
| 接受率 | 草拟 token 被采纳的比例，低于 0.5 会反噬 | [3](/explain/inference/bandwidth-and-batching/) |
| TTFT | 从提交到产出首字的耗时，受排队与输入长度影响 | [4](/explain/inference/scheduling-and-latency/) |
| TPOT | 请求级平均每输出 token 耗时 | [4](/explain/inference/scheduling-and-latency/) |
| ITL | 相邻两输出 token 的步间间隔，p99 抓瞬时卡顿 | [4](/explain/inference/scheduling-and-latency/) |
| 分块预填充 | 长输入切小块混入解码批，防止整段阻塞 | [4](/explain/inference/scheduling-and-latency/) |
| 抢占 | KV 满时踢出半途请求稍后重算，会拉爆尾延迟 | [4](/explain/inference/scheduling-and-latency/) |
| PD 分离 | 拆出预填充与解码独立池，算完经高速网传 KV | [4](/explain/inference/scheduling-and-latency/) |
| DP | 整模复制起独立副本，零卡间通信、装得下优先选 | [5](/explain/inference/parallelism-and-interconnect/) |
| TP | 机内切单层矩阵，每层 2 次 all-reduce | [5](/explain/inference/parallelism-and-interconnect/) |
| PP | 跨机按层分段传激活，装大稠密不降单请求延迟 | [5](/explain/inference/parallelism-and-interconnect/) |
| EP | MoE 专家分卡，靠 all-to-all 跨机并行 | [5](/explain/inference/parallelism-and-interconnect/) |
| all-reduce | 所有卡求和后广播结果 | [5](/explain/inference/parallelism-and-interconnect/) |
| 气泡 | 流水线填充和排空时的 GPU 空转 | [5](/explain/inference/parallelism-and-interconnect/) |
| gang scheduling | 整组 Pod 一起准入调度，避免半组占卡死锁 | [6](/explain/inference/platform-and-operations/) |
| DRA | 按设备属性申请 GPU 的机制 | [6](/explain/inference/platform-and-operations/) |
| EPP | 按 KV 水位与前缀亲和选后端的网关路由器 | [6](/explain/inference/platform-and-operations/) |
| DCGM | NVIDIA 的 GPU 指标采集组件 | [1](/explain/inference/three-constraints/) |
