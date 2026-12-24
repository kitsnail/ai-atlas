---
title: 附录 三条路线与术语速查
description: 单卡吞吐对不上峰值走 1–3 站再回 6 站，加卡不加速走 4–3–5 站，线上变慢掉卡从 6 站往回查；先判少掉的是哪个数。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。索引页的跳站规则按单站算；现场问题常横跨几站，下面三条路线各走能改变归因的站，三条都不像就回[地图](/explain/gpu/)从头读。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/diagnostic-routes.svg" alt="GPU 附录三条诊断路线：路线 A 单卡吞吐低经过第 1、2、3、6 站并跳过第 4、5 站；路线 B 加卡不加速或多租户共享经过第 4、3、5 站并跳过第 1、2 站；路线 C 线上变慢、ECC 或掉卡经过第 6、3、1、5 站并跳过第 2、4 站。阅读提示：彩色圆点按箭头顺序走，灰色虚框表示暂时跳过的站。" />
  <figcaption>图 1　三条现场路线只走能改变归因的站；跳过站在换卡或改机器后再回头核对。</figcaption>
</figure>

## 路线 A　按峰值算的预算，实测差一大截

问题：白皮书单卡 989 TFLOPS，自己的 kernel 连零头都不到。产出是一句归因：少掉哪一站的数，而不是盲目加卡。

1. **[第 1 站 执行模型与占用率](/explain/gpu/execution-model/)**：核对活跃 warp 数与每 SM 上限 64，填不满就盖不住几百周期的访存延迟，算力再大也发不出去。
2. **[第 2 站 算力单元](/explain/gpu/compute-units/)**：先对口径——白皮书最低精度列常带稀疏，直接引用会高 2 到 4 倍；再确认格式与形状映射到 mma 指令。
3. **[第 3 站 内存层次](/explain/gpu/memory-hierarchy/)**：把 FLOP/byte 与拐点 295 比较；落在斜线一侧时，换卡、超频都不动它，只能砍分母。
4. **[第 6 站 功耗与可靠性](/explain/gpu/power-and-reliability/)**：满载看 `Clocks Event Reasons`，`SW Power Cap` 为 `Active` 就按实际频率折算预算。

不看：第 4、5 站。单卡的账没算清，别的卡和租户都还没进场。

## 路线 B　加卡不加速，或者一张卡要分给几个组

问题：两张卡跑一个模型比一张还慢，或几组人共用一台机器。产出是一张切分方案：哪些卡必须在同域，何时该切分而非加卡。

1. **[第 4 站 互联](/explain/gpu/interconnect/)**：查 `nvidia-smi topo -m`，组内交叉处须全是 `NV#`；见 `PIX`/`PXB` 即落回 63 GB/s 档，见 `SYS` 已跨插槽。多机走网卡，不走 NVLink；跨机通信退回主机内存再查[GPUDirect RDMA 专题](/explain/gpu/gpudirect-rdma/)，喂卡跨 NUMA 再查[NUMA 亲和专题](/explain/gpu/numa-alignment/)。
2. **[第 3 站 内存层次](/explain/gpu/memory-hierarchy/)**：确认非切不可的理由是容量还是带宽；省显存的出路都在换额外搬运，切完回屋顶线重算强度。
3. **[第 5 站 切分](/explain/gpu/partitioning/)**：多租户共享靠 MIG 卖边界；MPS 只省上下文开销不隔离，时间分片连同时执行都做不到。

不看：第 1、2 站。卡内发射与单指令乘加不随卡数改变，在多卡问题里是常量。

## 路线 C　线上变慢、报 ECC、卡掉线

问题：同一批任务今天慢了 20%，或进程退出、卡从总线消失。产出是排查顺序：先定卡能不能用，再定慢在哪一侧，最后看 kernel 与参数。

1. **[第 6 站 功耗与可靠性](/explain/gpu/power-and-reliability/)**：先按 XID 分应用侧、可恢复、硬件侧三类处置；ECC 看 `Aggregate` 增速，不看绝对值；用 `SW Power Cap` 判降频折扣。节点组件异常另查[GPU Operator 专题](/explain/gpu/operator-orchestration/)。
2. **[第 3 站 内存层次](/explain/gpu/memory-hierarchy/)**：跑 `nvidia-smi -q -d CLOCK,MEMORY`，两个 Memory 数不等就是显存降频，容量列也在此核对。
3. **[第 1 站 执行模型与占用率](/explain/gpu/execution-model/)**：`utilization.gpu` 显示 100% 不代表算满，须看 SM active 与 DRAM active 两个 profiling 指标。
4. **[第 5 站 切分](/explain/gpu/partitioning/)**：切过 MIG 的机器，重启后模式回到禁用、实例不弹性，是「时快时慢」的常见来源。

不看：第 2、4 站。数值格式和链路拓扑不会自己变；换卡或改机器后再回头对一遍。

## 术语速查

只收正文出现过、第一次遇到会挡路的词；每条一句话，「站」列直链回讲清楚它的页面。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| SM（流式多处理器） | 四个分区，每周期最多 4 条 warp 指令 | [1](/explain/gpu/execution-model/) |
| warp | 32 个线程编成一组，同走一条指令 | [1](/explain/gpu/execution-model/) |
| 占用率 | 活跃 warp 数除以每 SM 上限 64 | [1](/explain/gpu/execution-model/) |
| 尾部效应 | 网格非 SM 整数倍，最后一波拉低均值 | [1](/explain/gpu/execution-model/) |
| 本地内存 | 寄存器溢出的去处，物理在显存 | [1](/explain/gpu/execution-model/) |
| Tensor Core（张量核心） | 一条指令算一个 m16n8k 小块，不是一个数 | [2](/explain/gpu/compute-units/) |
| mma | 矩阵乘加指令，位宽减半则 k 翻倍 | [2](/explain/gpu/compute-units/) |
| FP8 | 8 位浮点，峰值是 FP16 的两倍 | [2](/explain/gpu/compute-units/) |
| FP4 | 4 位浮点，形状 m16n8k64 | [2](/explain/gpu/compute-units/) |
| 2:4 稀疏 | 一半权重为零且固定成对，才白得两倍 | [2](/explain/gpu/compute-units/) |
| 损失缩放 | 先乘常数，把梯度挪回可表示区间 | [2](/explain/gpu/compute-units/) |
| E4M3 | FP8 里尾数多一位的那档，适合权重与激活 | [2](/explain/gpu/compute-units/) |
| 算术强度 | 浮点运算数除以搬运字节数 | [3](/explain/gpu/memory-hierarchy/) |
| 屋顶线（Roofline） | 斜线是带宽上限、平台是算力上限 | [3](/explain/gpu/memory-hierarchy/) |
| 拐点 | 两条线的交点，约 295 FLOP/byte | [3](/explain/gpu/memory-hierarchy/) |
| 重算 | 用算力换显存，反传时重算前向激活 | [3](/explain/gpu/memory-hierarchy/) |
| 换页 | 用带宽换显存，冷块挪到主机内存 | [3](/explain/gpu/memory-hierarchy/) |
| PCIe | 通用总线，5.0 x16 单向约 63 GB/s | [4](/explain/gpu/interconnect/) |
| NVLink | 专用链路，H100 每卡 18 条，单向 450 GB/s | [4](/explain/gpu/interconnect/) |
| NVSwitch | 把机内链路收进交换芯片，域以机箱为界 | [4](/explain/gpu/interconnect/) |
| 张量并行 | 把一层切开分给几张卡，每层都要 all-reduce | [4](/explain/gpu/interconnect/) |
| all-reduce | 把各卡的部分和加齐，这一步不产生新算力 | [4](/explain/gpu/interconnect/) |
| P2P（对等访问） | 卡对卡直达；被关掉要绕主机内存，带宽减半 | [4](/explain/gpu/interconnect/) |
| MIG（多实例 GPU） | 硬件切 SM 七份、显存八份，卖的是边界 | [5](/explain/gpu/partitioning/) |
| MPS（多进程服务） | 多进程共用一条上下文，省开销不隔离 | [5](/explain/gpu/partitioning/) |
| 时间分片 | 默认调度，轮流用整卡 | [5](/explain/gpu/partitioning/) |
| TDP（热设计功耗） | 配置上限，不是常态 | [6](/explain/gpu/power-and-reliability/) |
| SW Power Cap | 软件封顶压 SM 频率，算力按频率缩水 | [6](/explain/gpu/power-and-reliability/) |
| ECC | 单比特自动纠正、双比特只能检测，计数会涨 | [6](/explain/gpu/power-and-reliability/) |
| XID | 驱动报的编号，处置分应用侧、可恢复、硬件侧 | [6](/explain/gpu/power-and-reliability/) |
| GPUDirect RDMA (GDR) | 网卡经 BAR 窗口直读显存，省去上绕主机内存中转 | [专题 GDR](/explain/gpu/gpudirect-rdma/) |
| ACS | PCIe Switch 访问控制服务，开启上游重定向会阻断 P2P 直通 | [专题 GDR](/explain/gpu/gpudirect-rdma/) |
| Topology Manager | kubelet 准入时收拢 CPU/内存/设备拓扑提示的裁决点 | [专题 NUMA](/explain/gpu/numa-alignment/) |
| GPU Operator | 按依赖自动编排驱动、Container Toolkit 与设备插件的控制器 | [专题 Operator](/explain/gpu/operator-orchestration/) |
