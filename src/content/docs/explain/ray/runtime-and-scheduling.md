---
title: 第 2 站 运行时与调度：Raylet 先筛后选，资源是令牌
description: Ray 通过每节点的 Raylet 去中心化调度，先筛声明资源够用的节点再由策略选一；资源是逻辑令牌，autoscaler 按缺口扩容。
stage: seedling
sidebar:
  order: 2
---

**你在哪。** 上一站的远程调用已经发出去了，这一站问的是：谁决定这个任务在哪台机器上跑。答案是分布在每个节点上的 `Raylet` 调度器，而它手里能用的只有每台机器声明的资源数字。

<figure class="atlas-figure">
  <img src="/diagrams/ray/runtime-scheduling.svg" alt="Ray 任务调度图：主流程为 driver 或 worker 提交 task、本机 Raylet 按声明资源筛选可行节点并由策略选一、租约交由本机或远端 Raylet、worker 执行；GCS 广播资源视图不逐个调度；下方左卡说明资源是逻辑令牌不做 CPU 隔离；右卡 autoscaler 监听资源积压扩容节点供给；右下红卡标出单任务超单节点容量时扩不出来。" />
  <figcaption>图 1　图看的是「谁决定任务落在哪台机器」。每节点都跑 Raylet；资源卡说明调度比较什么，autoscaler 在资源积压时扩容节点供给。</figcaption>
</figure>

**三件必须记住的事。** 一是进程角色与去中心化调度：Ray 采用自下而上的分布式调度，**每个节点（无论 head 还是 worker）都运行一个 `Raylet` 守护进程**，内含本地调度器与 Plasma 对象存储管理器。head 节点额外运行全局控制存储（Global Control Store，GCS，记录集群元数据）、autoscaler（自动扩缩容组件）和 driver；worker 节点同样运行 `Raylet`、worker 进程与本地对象存储。提交任务时，worker 先向本机 `Raylet` 申请资源；本机满足不了或按策略需跨机时，`Raylet` 依据 GCS 广播的集群资源视图，把任务租约转交远端节点的 `Raylet`（GCS 只管集群元数据，不逐个调度普通 task）。GCS 默认把状态放在内存里，它挂掉时整个集群失败。二是资源是逻辑令牌：节点启动时声明自己有多少 CPU 和 GPU，调度器只拿这些数字做准入，声明不限制物理使用，也不做 CPU 隔离。三是调度分两步：先按资源声明和标签选择器（label selector）筛出可行节点，再由策略（如 `DEFAULT`、`SPREAD`）从中选一个。

这两步在 Kubernetes 上还有一层。要看某个 Ray Pod 能否被 Kubernetes 放到节点上，敲：

```bash
kubectl describe pod <pod名> -n <命名空间>
```

这条命令看的是 K8s 层的调度，不是 Ray 的逻辑调度，两者不能互相替代。Pod 处于 Pending 时，末尾 Events 段里若有 `FailedScheduling` 事件，消息会写明哪类资源不够，形如 `Insufficient cpu`。判读时，若原因是资源不足，就把 Pod 的 requests 和节点可分配量对一遍；若 Events 为空，问题就不在资源，要去看别的层。

**代价与征兆。** 资源是声明，不是测量。调度器不知道任务实际占了多少 CPU，autoscaler 也只监听不可满足的逻辑资源积压，忽略应用指标与物理利用率：1 CPU 的 worker 跑满但声明无缺口时不会扩容。另一种扩不出来，是单个任务需求超过任一节点总量，扩再多同型号节点也放不下。Kubernetes 上节点本身还需另配 Kubernetes cluster autoscaler 供给。空闲缩容默认值也不同：VM 版默认 5 分钟，KubeRay 版默认 60 秒。

**容易走错的地方。** 一是以为 `num_cpus` 会限制实际 CPU。它只是记账：声明 1 个 CPU 的任务并不会被关在一个核上，照样能把机器跑满，而其他任务只能看到剩下的声明数。二是以为扩了 Pod 就等于扩了节点。Pod 要调度到节点上，节点不够就得由 Kubernetes 那一层供给；只加 Pod 副本，声明的资源缺口可能依旧存在。三是以为 actor 的占用是一个固定值。actor 创建调度时占 1 个 CPU，运行时占 0 个，所以建议为 actor 显式写 `num_cpus`，而不是依赖默认值。

**一句话检验：** 给你一个 1 CPU 的 worker，上面跑着一个占满 CPU 的任务，队列里又来一个要 1 CPU 的任务，你能不能不看 top，只凭声明的资源判断它会排队还是落位，并说清理由。

**一句话复述：** 每节点的 `Raylet` 按声明资源先筛可行节点、再由策略选一并转交租约；资源是记账令牌，autoscaler 只在逻辑资源积压时扩容节点池。

**延伸阅读。**

- [Ray 调度概览](https://docs.ray.io/en/latest/ray-core/scheduling/index.html) —— 两步筛选与 DEFAULT、SPREAD 两种策略的定义；要挑策略时先读它。
- [Ray 资源模型](https://docs.ray.io/en/latest/ray-core/scheduling/resources.html) —— 逻辑资源、分数资源与 CUDA_VISIBLE_DEVICES 的边界；写 num_gpus 小数前读它。
- [Ray 集群关键概念](https://docs.ray.io/en/latest/cluster/key-concepts.html) —— head 与 worker 的分工、Raylet 角色以及 autoscaler 只看逻辑需求的说明。
