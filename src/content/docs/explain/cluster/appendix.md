---
title: 附录 三条路线与术语速查
description: 节点看不见卡先查缺口链，作业排不上先查调度四处，掉卡先查可靠性闭环；三条路线各带一个问题进门。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着问题来，走对应路线；三条都不像，再从「缺口链全貌」顺序读一遍，约 20 分钟。

## 路线 A　Pod 起不来，或进容器看不见卡

入口问题是「Pod 起不来，或者进了容器却看不见 GPU，断在哪一道」。

1. [缺口链全貌](/explain/cluster/what-is-the-gap-chain/)：先定位断点。`allocatable` 里没有资源名，断在上报，去查驱动与设备插件；资源名在但一直 Pending，断在记账。
2. [加速器怎样从节点走到 Pod](/explain/cluster/accelerator-access/)：断在上报之后，看分配与放进容器这两步，核对容器运行时是否落实了设备描述。
3. [存储路径](/explain/cluster/storage-path/)：如果卡能看见，但数据路径或读写报错，再看卷供给、挂载与访问模式这三道。

不看：[可靠性闭环](/explain/cluster/reliability-loop/)。它管的是已经在跑的作业，不解释 Pod 为什么起不来。

产出是一句断点定位：断在第几道缺口，以及对应要查的组件（驱动、设备插件、kubelet 或存储插件）。

## 路线 B　训练作业一直 Pending，或多机卡死在排队与抢占

入口问题是「作业提交了，Pod 却一直 Pending；或者多机作业只起来一半，半组卡住」。

1. [调度器为什么要为训练任务补四处](/explain/cluster/scheduling-gaps/)：先判断属于哪一处。Pod 都不存在，多半是配额或排队；Pod 停在 Pending 并带 `Insufficient`，多半是成组绑定凑不够最小人数，或抢占找不到可让出的节点。
2. [缺口链全貌](/explain/cluster/what-is-the-gap-chain/)：调度处排除之后，确认资源名已经上报、记账没有问题，再回到缺口链看记账之后的接线与地址。

不看：[加速器接入四步](/explain/cluster/accelerator-access/) 与 [存储路径](/explain/cluster/storage-path/)。作业连 Pod 都没起来时，它们与排队无关。

产出是一句定位：卡在配额、排队、成组绑定还是抢占，以及要去查的作业或队列对象。

## 路线 C　训练跑着跑着掉卡或节点失联

入口问题是「作业跑了几天，某张卡报错或某个节点失联，任务为什么停了，又该怎样接着跑」。

1. [可靠性闭环](/explain/cluster/reliability-loop/)：按发现、摘除、恢复三段逐段核对。先找证据（驱动日志、DCGM 指标），再看判定是否已落到 Node 的 condition、taint 或 `allocatable` 上，最后看重建的 Pod 是否从 checkpoint 续跑。
2. [加速器怎样从节点走到 Pod](/explain/cluster/accelerator-access/)：坏卡摘掉之后，若要把替换卡重新接进来，对照四步确认报数与分配都已恢复。

不看：[存储路径](/explain/cluster/storage-path/)、[调度器为什么要补四处](/explain/cluster/scheduling-gaps/)。掉卡之后的问题在节点与恢复，不在排队。

产出是一张三段表：每段有没有证据、判定有没有落到对象、任务是否已经从 checkpoint 接着跑。

## 术语速查

只收 cluster 五篇正文里出现过、第一次读会挡路的词；说不清的，回对应页看。

| 词 | 一句话 | 对应页 |
| --- | --- | --- |
| 缺口链 | 一块 GPU 到 Pod 能算要过的七道缺口，断在哪一道决定症状 | [缺口链全貌](/explain/cluster/what-is-the-gap-chain/) |
| 扩展资源（extended resource） | 形如 `厂商域名/资源类型` 的整数资源名，由设备插件报出 | [加速器接入四步](/explain/cluster/accelerator-access/) |
| 设备插件（device plugin） | 以 DaemonSet 运行，向 kubelet 注册并上报设备数与健康状况 | [加速器接入四步](/explain/cluster/accelerator-access/) |
| 可分配资源（allocatable） | 节点上供调度器使用的资源数，调度器只认这里的键 | [缺口链全貌](/explain/cluster/what-is-the-gap-chain/) |
| 容器设备接口（CDI） | 用文件描述设备、由运行时统一落实到容器的规范 | [加速器接入四步](/explain/cluster/accelerator-access/) |
| 虚拟功能（Virtual Function，VF） | 把一块计算网卡切成的若干虚拟网卡，承接 Pod 的 RDMA 流量 | [缺口链全貌](/explain/cluster/what-is-the-gap-chain/) |
| 网络附加定义（NAD） | 定义 Pod 额外网卡用哪个 CNI 与资源名的对象，由 Multus 读取 | [缺口链全貌](/explain/cluster/what-is-the-gap-chain/) |
| 策略路由 | 按源地址分表，让每块网卡的回包走自己的出口 | [缺口链全貌](/explain/cluster/what-is-the-gap-chain/) |
| 集群队列（ClusterQueue） | Kueue 里的资源池，nominalQuota 是名义配额，可按 cohort 向他队借用 | [调度器为什么要补四处](/explain/cluster/scheduling-gaps/) |
| 成组调度（Gang Scheduling） | 一组 Pod 要么全部一起绑定，要么都不绑，避免半组占着资源干等 | [调度器为什么要补四处](/explain/cluster/scheduling-gaps/) |
| 抢占 | 资源紧时移走优先级更低的 Pod 或作业，让高优先级的落上去 | [调度器为什么要补四处](/explain/cluster/scheduling-gaps/) |
| 持久卷申领（PVC）与持久卷（PV） | Pod 声明要一块卷（PVC），由控制面绑定到实际卷（PV） | [存储路径](/explain/cluster/storage-path/) |
| 访问模式（RWO / ROX / RWX） | 卷声明的使用范围：单节点读写、多节点只读、多节点读写 | [存储路径](/explain/cluster/storage-path/) |
| 污点（taint） | 挂在 Node 上的排斥标记；NoSchedule 只挡新 Pod，NoExecute 还会赶走在跑的 Pod | [可靠性闭环](/explain/cluster/reliability-loop/) |
| Xid | 驱动写进内核日志的 GPU 错误编号，是发现故障的原始证据 | [可靠性闭环](/explain/cluster/reliability-loop/) |
| 检查点（checkpoint） | 训练中间状态的保存，是任务掉线后能接着跑的唯一依据 | [可靠性闭环](/explain/cluster/reliability-loop/) |
