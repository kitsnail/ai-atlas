---
title: 附录 三条路线与术语速查
description: 迁移先看插件与算子，扩容先测扩展效率，选型先定效率口径和版本窗口；三条路线各带一个问题进门。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着问题来，走对应路线；三条都不像，回[地图](/explain/heterogeneous/)从第 1 站顺序读一遍，约 30 分钟。

## 路线 A　这张新卡能不能跑我的训练

入口问题是迁移成本：模型搬过去要改多少。产出是一张缺口清单——哪几个算子没核、补在哪一层、要等哪个插件版本。

1. **[第 4 站 框架后端适配](/explain/heterogeneous/framework-backends/)**：先把插件钉住的框架版本抄下来，确认能认出设备并报出设备数量；认不出设备，后面几站都不用看。
2. **[第 2 站 算子覆盖与回落](/explain/heterogeneous/operator-coverage/)**：拿自己的两个算子验有没有卡上的核，再看算子级 profile 里主机侧时间异常高的那几个 `aten` 算子，抓出静默回落。
3. **[第 1 站 编程模型与编译栈](/explain/heterogeneous/programming-model/)**：缺口大时才回来，对照前端语法、中间表示与后端代码生成三道翻译，判断补一个核是写 Triton 还是写设备语言。

不看：[第 3 站](/explain/heterogeneous/interconnect/)（单机还没跑满）、[第 5 站](/explain/heterogeneous/portability/)（只有一个平台，无可比分数）、[第 6 站](/explain/heterogeneous/lifecycle/)（先用现有窗口跑通）。

## 路线 B　多机加卡不涨点

入口问题是「从 1 机加到 2 机，总吞吐为什么没翻倍（每卡吞吐保持率多高）」。产出是一句话定位：瓶颈在静默回落、在链路，还是缺融合核。

1. **[第 3 站 卡间互联与多机扩展](/explain/heterogeneous/interconnect/)**：先算 2 机与 1 机的总吞吐比值及每卡吞吐保持率，再看通信时间占比随卡数的走向。
2. **[第 2 站 算子覆盖与回落](/explain/heterogeneous/operator-coverage/)**：比值低不一定是链路，先查卡上利用率的规律低谷和 step time 抖动——静默回落会把后面的通信一起拖慢。
3. **[第 1 站 编程模型与编译栈](/explain/heterogeneous/programming-model/)**：若计算跑在逐算子拼起来的版本上，`T_comp` 被放大，分母变大导致通信占比 `T_comm / (T_comp + T_comm)` 虚低，会掩盖后续补融合核后才暴露的通信墙。

不看：[第 4 站](/explain/heterogeneous/framework-backends/)、[第 5 站](/explain/heterogeneous/portability/)、[第 6 站](/explain/heterogeneous/lifecycle/)。作业起得来、卡加得动，说明接入和版本都还在窗口内。

## 路线 C　选型、汇报、采购

入口问题是「两三种卡选一张，报告里凭什么」。产出是一张取舍表，每行一个候选卡：效率分数、它最差的平台、这套栈的失效日期。

1. **[第 5 站 性能可移植性的对比口径](/explain/heterogeneous/portability/)**：按「跨平台只比效率的调和平均，最差平台定分数」写死平台集与效率基；一个平台跑不动就整体记零，汇报里要讲明白。
2. **[第 6 站 驱动、编译器、框架的版本窗口](/explain/heterogeneous/lifecycle/)**：对照「四类兼容机制各管一段边界」查兼容矩阵那一格，把这套栈的存活期和升级连带项写进同一行。
3. **[第 4 站 框架后端适配](/explain/heterogeneous/framework-backends/)**：核对训练栈和推理栈两条独立版本线，只测一个会漏。
4. **[第 2 站 算子覆盖与回落](/explain/heterogeneous/operator-coverage/)**：实跑自己模型验算子覆盖；峰值之间拉不开差距，算子覆盖才拉得开。

不看：[第 1 站](/explain/heterogeneous/programming-model/)的三道翻译、[第 3 站](/explain/heterogeneous/interconnect/)的拓扑选路，只在被追问时回去补。

## 术语速查

只收六站正文里出现过、第一次读会挡路的词；说不清的，点「站」列直达对应站。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| 统一计算设备架构（CUDA） | 线程和共享内存自己排的最底层并行模型 | [1](/explain/heterogeneous/programming-model/) |
| HIP | 与 CUDA 同语法、只换后端的移植层 | [1](/explain/heterogeneous/programming-model/) |
| SYCL | Khronos 的单源异构 C++ 编程模型，主机与设备同源码编译 | [1](/explain/heterogeneous/programming-model/) |
| 多层中间表示（MLIR） | 把前端语言和目标指令集都当方言的中间层 | [1](/explain/heterogeneous/programming-model/) |
| 方言（dialect） | 中间表示里的一门语言，编译器在方言间逐级下降 | [1](/explain/heterogeneous/programming-model/) |
| 逐级下降（lowering） | 从高层方言翻到低层方言，每一步都可能丢写法 | [1](/explain/heterogeneous/programming-model/) |
| 即时执行（eager mode） | 图编译器在断点处切分子图后，断点退回 Python 逐算子跑 | [1](/explain/heterogeneous/programming-model/) |
| 图编译器 | 只认前端语法子集的编译路径，遇动态控制流在断点处切分子图 | [1](/explain/heterogeneous/programming-model/) |
| 融合核 | 多个算子合成一次卡上执行，换卡时最先缺 | [1](/explain/heterogeneous/programming-model/) |
| DSL | 块级领域特定语言，只写块上运算 | [1](/explain/heterogeneous/programming-model/) |
| ATen | PyTorch 的 C++ 张量库，算子注册与分派的底层承载体 | [2](/explain/heterogeneous/operator-coverage/) |
| 分派键（dispatch key） | 决定一次算子调用交给哪个实现的键 | [2](/explain/heterogeneous/operator-coverage/) |
| 兜底实现（fallback） | 没注册的键落到这里，报错或转给别的设备 | [2](/explain/heterogeneous/operator-coverage/) |
| CPU 回落 | 缺核的算子把输入拷回主机算完再拷回 | [2](/explain/heterogeneous/operator-coverage/) |
| 静默回落 | 配了兜底的回落，只慢不报错 | [2](/explain/heterogeneous/operator-coverage/) |
| PrivateUse1 | PyTorch 预留给树外第三方硬件插件的扩展分发键 | [2](/explain/heterogeneous/operator-coverage/)、[4](/explain/heterogeneous/framework-backends/) |
| 私有互联 | 加速卡之间点对点的专用通道，覆盖看拓扑 | [3](/explain/heterogeneous/interconnect/) |
| PCIe | 经过主机侧交换的通用总线，通常比私有互联慢，倍数随代际 | [3](/explain/heterogeneous/interconnect/) |
| RDMA | 跨机集合通信走的远程直接内存访问网络 | [3](/explain/heterogeneous/interconnect/) |
| 集合通信 | 多卡之间交换梯度或激活的通信 | [3](/explain/heterogeneous/interconnect/) |
| 拓扑感知 | 按进程所在链路选路，避免绕远 | [3](/explain/heterogeneous/interconnect/) |
| 每卡吞吐 | 总吞吐除以卡数，判断加卡是否划算 | [3](/explain/heterogeneous/interconnect/) |
| 扩展效率 | 实际加速与线性加速的比值 | [3](/explain/heterogeneous/interconnect/) |
| 插件 | 把设备名、设备模块和算子注册进框架的独立包 | [4](/explain/heterogeneous/framework-backends/) |
| 兼容矩阵 | 框架版本与厂商版本的可用组合表 | [6](/explain/heterogeneous/lifecycle/) |
| 性能可移植性 | 用效率而非吞吐做的跨平台对比口径 | [5](/explain/heterogeneous/portability/) |
| 调和平均 | 被最差平台拽住的平均，慢一倍比快一倍更难补 | [5](/explain/heterogeneous/portability/) |
| 架构效率 | 以理论峰值为基；以最优实现为基的叫应用效率 | [5](/explain/heterogeneous/portability/) |
| 版本窗口 | 驱动、运行时、框架共享的一段兼容区间 | [6](/explain/heterogeneous/lifecycle/) |
| 前向兼容包（cuda-compat） | 让旧驱动跑新运行时的补丁，只在规定版本边界内有效 | [6](/explain/heterogeneous/lifecycle/) |
| 轮子（wheel） | 框架安装包，自带运行时，按运行时版本分别构建 | [6](/explain/heterogeneous/lifecycle/) |
