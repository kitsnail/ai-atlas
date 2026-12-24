---
title: GPU 体系结构怎么读：三个数，一条边界
description: GPU 只有三个数——算力、带宽、容量——加一条功耗与可靠性边界；六个站都是这四个约束下的取舍。
stage: budding
sidebar:
  order: 0
---

限制一块 GPU 的一直只有三个数——算力、显存带宽、显存容量——加一条功耗与可靠性边界。型号换代改这四个量，架构特性在它们之间做取舍；认全它们，推理与训练地图里的黑箱就都有了位置。

图 1 把四个约束和六个站画在同一张地图上，追问四件事：算力发不发得出、数据供不供得上、资源怎么跨卡或跨租户流动、标称值在哪里被打折。编号即推荐阅读顺序。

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

按顺序读需 30–40 分钟；带问题来直接走[附录的三条路线](/explain/gpu/appendix/)。也可按症状跳站：利用率高却不快看第 1 站，换格式吞吐变看第 2 站，装不下或带宽紧看第 3 站，多卡与切分看第 4、5 站，降频或掉卡看第 6 站。

一句话复述：SM 发射，Tensor Core 计算，HBM 供数，NVLink 借卡，MIG 切分，功耗与 ECC 收税。同一块 GPU 的另外两本账见[推理集群地图](/explain/inference/)与[训练集群地图](/explain/training/)。
