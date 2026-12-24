---
title: 可靠性闭环：坏卡和掉线的节点，发现、摘除、恢复各归谁
description: 设备与节点出问题时，发现、摘除、恢复三段各归不同机制；越靠近硬件证据越足，越靠近调度决定权越大。
stage: budding
sidebar:
  order: 5
---

:::note[核心结论]
坏卡与掉节点要过**发现、摘除、恢复**三段，前一段不交接，后一段拿不到。越靠近硬件证据越实，越靠近调度决定权越大；**看到坏卡只是证据，落成对象才算判定**。
:::

<figure class="atlas-figure">
  <img src="/diagrams/cluster/reliability-loop.svg" alt="证据不落对象、判定落到 Node 的两个字段、被摘掉的 Pod 从头重建的三段关系" />
  <figcaption>图 1　三段各落在哪里：证据只是信号，判定才写进对象。</figcaption>
</figure>

## 发现、摘除、恢复三段各有落点，证据不等于动作

从硬件报错到任务续跑，信号必须跨过三段边界：

```text
硬件 / 驱动 ──(1. 发现：Xid / nvidia-smi / DCGM)────▶ 信号留日志与监控（不落对象）
            ──(2. 摘除：condition → taint / allocatable)──▶ 判定落对象，挡新 Pod 或驱逐
            ──(3. 恢复：Job backoffLimit + checkpoint)────▶ 重建 Pod 并从检查点续跑
```

第一段是发现。Xid 是驱动写进内核日志的错误编号，需配设备标识指到某张卡；`nvidia-smi` 查属性与 ECC 计数；DCGM 用被动字段持续盯。它们只产信号，不做判定。

证据与动作必须拆开。Xid、驱动输出与 DCGM 指标都不落对象，Event 也有保留期，只能当线索。

摘掉节点会波及同节点其他 Pod，还受 PodDisruptionBudget 约束（防止健康副本跌破预算），所以必须先落对象状态，不能让一行日志直接驱逐 Pod。

## 节点健康走 taint，坏卡上报只扣 allocatable

第二段摘除分两条路：节点健康由 kubelet 写进 Node condition，控制面再转成 taint；设备插件报 `Unhealthy` 时只扣减 `status.allocatable`，不改 `status.capacity` 也不打 taint。

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **Node condition** | kubelet 写节点健康状态，供控制面转译 | 调度器不直接读取 | condition 已异常却未产生 taint |
| **taint: NoSchedule** | 阻止新 Pod 调度到异常节点 | 不处理已在跑的 Pod | 节点异常但旧任务继续挂死占卡 |
| **taint: NoExecute** | 挡新 Pod 并驱逐不容忍的在跑 Pod | 误判会波及同节点其他 Pod | 健康任务被逐或触发 PDB 阻断驱逐 |
| **设备插件 Unhealthy** | 扣减 `status.allocatable` 隔离坏卡 | 不打 taint，不驱逐在跑 Pod | `capacity` 满卡但新作业持续 Pending |

## 现场查节点 taint 看判定落点，空输出不代表设备健康

排查第二段是否已经生效，先查节点上的 taint：

```bash
kubectl get node <节点名> -o jsonpath='{range .spec.taints[*]}{.key}{" "}{.effect}{"\n"}{end}'
```

输出每行是一个 taint 的键与效果，形如 `node.kubernetes.io/unreachable NoExecute`（示例值）。看到健康相关 taint，说明判定已落到对象上。

若没有任何输出，只说明控制面未据此打标，不能断定设备健康；设备插件那一路落在 `status.allocatable`，需要另外核对。

## 控制面只负责从头重建 Pod，续跑进度只能靠 checkpoint

第三段是恢复。被摘掉的 Pod 会被重建，但重建是从头开始：Job 管重试与退避，`backoffLimit` 是重试上限（默认 6）。

调度层只能重启容器，不能替训练保存中间状态，保存与读回必须由训练脚本通过 checkpoint 实现。

存盘间隔决定最坏丢多少进度，官方只给示例，取值由训练团队决定。存法见[checkpoint](/explain/storage/checkpoint/)，训练侧续跑见[容错与恢复](/explain/training/fault-tolerance/)。

:::caution[三个最容易踩的可靠性误判]
- **内核日志出了 Xid 集群就会自动摘卡** → Xid、驱动输出与 DCGM 只是信号，判定写进 taint 或 `allocatable` 才会影响调度。
- **读到 volatile 计数为 0 就认定卡历史干净** → volatile 计数在没有活跃客户端时会被重置，0 不代表从未出错。
- **看 `status.capacity` 满卡就以为没有坏卡** → 设备插件报 `Unhealthy` 时 `capacity` 保持物理总数不变，只扣减 `status.allocatable`。
:::

**一句话复述。** 发现靠驱动与监控，摘除归控制面，恢复靠 checkpoint 与重试，三段断在哪一段，任务就停在哪一段。

**自检：某节点 GPU 报 `Unhealthy`，此时新 Pod 排不进来，为什么正在跑的训练 Pod 却没有被自动驱逐？**

<details>
<summary>核对思路</summary>

设备插件上报 `Unhealthy` 只扣减节点的 `status.allocatable`，既不写 Node condition，也不打 `NoExecute` taint；因此调度器不再往坏卡排新 Pod，但已在跑的 Pod 不会被驱逐。

</details>

下一站：[附录 三条路线与术语速查](/explain/cluster/appendix/)——按症状直达三条排障路线，速查集群领域高频术语。

**延伸阅读。**

- [Kubernetes Taints and Tolerations](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/) —— NoSchedule / NoExecute 污点与驱逐机制。
- [NVIDIA DCGM 文档](https://docs.nvidia.com/datacenter/dcgm/latest/user-guide/index.html) —— 被动字段监控与健康检查说明。
