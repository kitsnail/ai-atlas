---
title: GPU 体系结构怎么读：三个数，一条边界
description: GPU 只有三个数——算力、带宽、容量——加一条功耗与可靠性边界；六个站都是这四个约束下的取舍。
stage: seedling
sidebar:
  order: 0
---

一块 GPU 跑任何负载，限制它的一直只有三个数：每秒能算多少次浮点运算、每秒能从显存搬多少字节、能装多少字节；再往外，是一条功耗与可靠性边界。型号换代改的是这三个数与这条边界，架构特性则是在它们之间做取舍——没有哪个特性能同时把四个量做大。把这四个量认全，推理与训练两张地图里被跳过的黑箱就都有了位置。

图 1 把四个约束和六个站放在同一张地图上。中心不是目录，而是一组要反复回看的问题：算力能不能发出去，数据能不能及时供上，资源怎样跨卡或跨租户流动，以及标称数字在哪里被功耗和可靠性打折。编号仍是推荐阅读顺序。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/overview-map.svg" alt="GPU 总览地图：中心是算力、带宽、容量和功耗与可靠性四个约束，周围六个站分别解释执行模型、算力单元、内存层次、互联、切分以及功耗与可靠性。" />
  <figcaption>图 1　先认全四个约束，再沿六个站追踪资源如何产生、流动、共享和被打折。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [执行模型与占用率](/explain/gpu/execution-model/) | 流式多处理器（Streaming Multiprocessor，SM）按 warp 发射，占用率低时延迟藏不住 |
| 2 | [算力单元](/explain/gpu/compute-units/) | Tensor Core 把矩阵乘做成分块流水，数值格式决定算力峰值 |
| 3 | [内存层次](/explain/gpu/memory-hierarchy/) | 寄存器到高带宽内存（High Bandwidth Memory，HBM）分四级，算术强度对 roofline 才有意义 |
| 4 | [互联](/explain/gpu/interconnect/) | PCIe 与 NVLink 差一个量级，单机内的互联域有物理边界 |
| 5 | [切分](/explain/gpu/partitioning/) | 多实例 GPU（Multi-Instance GPU，MIG）按比例切显存与带宽，不是免费扩容 |
| 6 | [功耗与可靠性](/explain/gpu/power-and-reliability/) | 功耗墙先降频，错误纠正码（Error Correcting Code，ECC）与 XID 报错决定卡还能不能用 |

**延伸专题。** 六站之外，单机到集群落地常卡在三个接口：

| 专题 | 页面 | 入口问题 |
| --- | --- | --- |
| 专题 | [GPUDirect RDMA 为什么要绕开主机内存](/explain/gpu/gpudirect-rdma/) | 多机 RDMA 通信为什么悄悄退回主机内存中转？ |
| 专题 | [NUMA 亲和为什么影响喂卡速度](/explain/gpu/numa-alignment/) | 为什么 CPU、内存与 GPU 跨了 NUMA 节点，放行后无法补救？ |
| 专题 | [GPU Operator 管了哪几层组件](/explain/gpu/operator-orchestration/) | 驱动、容器运行时与设备插件谁等谁，预装驱动在哪条线断开？ |

按顺序读，30–40 分钟；带问题来，走[附录的三条路线](/explain/gpu/appendix/)。也可以直接跳站：利用率显示很高却不觉得快，第 1 站；换了数值格式吞吐就变，第 2 站；装不下或带宽吃紧，第 3 站；多卡与切分，第 4、5 站；降频、ECC 报错、卡掉线，第 6 站。

一句话复述：SM 发射，Tensor Core 计算，HBM 供数，NVLink 借卡，MIG 切分，功耗与 ECC 收税。同一块 GPU 的另外两本账见[推理集群地图](/explain/inference/)与[训练集群地图](/explain/training/)。
