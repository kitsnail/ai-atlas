---
title: 第 2 站 运行时与调度：Raylet 先筛后选，资源是令牌
description: Ray 通过每节点的 Raylet 去中心化调度，先筛声明资源够用的节点再由策略选一；资源是逻辑令牌，autoscaler 按缺口扩容。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
每个节点都运行 `Raylet` 做去中心化调度：先按声明资源与标签筛出可行节点，再由策略选一并转交租约。资源只是记账令牌、不做 CPU 隔离；autoscaler 只监听逻辑资源积压。
:::

<figure class="atlas-figure">
  <img src="/diagrams/ray/runtime-scheduling.svg" alt="Ray 任务调度图：主流程为 driver 或 worker 提交 task、本机 Raylet 按声明资源筛选可行节点并由策略选一、租约交由本机或远端 Raylet、worker 执行；GCS 广播资源视图不逐个调度；下方左卡说明资源是逻辑令牌不做 CPU 隔离；右卡 autoscaler 监听资源积压扩容节点供给；右下红卡标出单任务超单节点容量时扩不出来。" />
  <figcaption>图 1　图看的是「谁决定任务落在哪台机器」。每节点都跑 Raylet；资源卡说明调度比较什么，autoscaler 在资源积压时扩容节点供给。</figcaption>
</figure>

## 每个节点都跑 Raylet，普通 task 按「先筛后选」去中心化落位

每个节点（head 与 worker）都运行 `Raylet`（含本地调度器与 Plasma 管理器），任务调度链路如下：

```text
1. 提交申请：driver / worker 向本机 Raylet 申请资源
2. 筛选可行节点：依 GCS 广播的资源视图，按资源声明与 label selector 过滤
3. 策略选一：按 DEFAULT / SPREAD 选定本机或远端节点，转交租约给目标 Raylet
4. 节点执行：目标 Raylet 派发给本地 worker 进程运行
```

head 节点额外运行全局控制存储（Global Control Store，GCS，存集群元数据）、autoscaler 与 driver；worker 节点同样跑 `Raylet`、worker 与本地对象存储。GCS 不逐个调度普通 task，但默认状态在内存，挂掉则集群失败。

## 声明资源只是逻辑令牌，autoscaler 与 K8s 各管一层供给

节点声明的 CPU/GPU 仅作准入记账，不限制物理使用也不做 CPU 隔离。autoscaler 只监听逻辑资源积压，忽略物理利用率；空闲缩容默认 VM 版 5 分钟、KubeRay 版 60 秒。

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **Raylet 调度** | 按声明数与策略（`DEFAULT`/`SPREAD`）分派租约 | 不测任务实际 CPU 消耗 | 声明有余量但节点物理跑满 |
| **逻辑资源声明** | 以 `num_cpus`/`num_gpus` 做准入记账 | 不做 CPU 隔离，单核可打满整机 | 1 CPU worker 跑满但无缺口，不扩容 |
| **Ray autoscaler** | 监听逻辑资源积压并扩容节点池 | 忽略物理负载；单任务超单机容量无解 | 扩同型节点仍放不下，队列积压 |
| **K8s 节点供给** | 将 Pod 调到节点，缺节点需 cluster autoscaler | 与 Ray 分层，单扩 Pod 不等于有节点 | Pod 持续 `Pending`，报 `FailedScheduling` |

## Pod 卡在 Pending 时，用 kubectl describe 区分 K8s 层与 Ray 层

确认 Ray Pod 能否落到 K8s 节点，执行只读命令（查 K8s 层，不替代 Ray 逻辑调度）：

```bash
kubectl describe pod <pod名> -n <命名空间>
```

`Pending` 时看末尾 `Events`：若报 `FailedScheduling`（如 `Insufficient cpu`），核对 Pod `requests` 与节点可分配量；若 `Events` 为空，转查其他层。

:::caution[三个最容易踩的调度误判]
- **以为 `num_cpus` 会限制实际 CPU 用量** → 它只是记账令牌，声明 1 CPU 照样能把机器跑满，其他任务只能看到剩下的声明数。
- **以为扩了 worker Pod 就等于扩了算力** → Pod 仍需调度到物理节点，节点不够必须另配 Kubernetes cluster autoscaler 供给。
- **以为 actor 的 CPU 占用是固定值** → actor 创建调度时默认占 1 CPU、运行时占 0 个，应显式写 `num_cpus` 而非依赖默认值。
:::

**一句话复述。** 每节点的 `Raylet` 按声明资源先筛可行节点、再由策略选一并转交租约；资源是记账令牌，autoscaler 只在逻辑资源积压时扩容节点池。

**自检：给你一个 1 CPU 的 worker，上面跑着一个占满 CPU 的任务，队列里又来一个要 1 CPU 的任务，不看 top、只凭声明的资源，它会排队还是落位？**

<details>
<summary>核对思路</summary>

取决于运行中任务的声明值：若在跑任务声明了 `num_cpus=1`，该 worker 可用声明数为 0，新任务必须排队；若在跑任务声明了 `num_cpus=0`（或仅声明很小分数）却跑满物理 CPU，Raylet 看到声明余量仍够 1 CPU，会继续把新任务落到这台机器上。

</details>

下一站：[第 3 站 对象与故障：owner 记账，GCS 单点](/explain/ray/object-store-and-faults/)——任务落到节点跑起来之后，看结果数据存在哪、丢失了怎么重建。

**延伸阅读。**

- [Ray 调度概览](https://docs.ray.io/en/latest/ray-core/scheduling/index.html) —— 两步筛选与 DEFAULT、SPREAD 两种策略的定义；要挑策略时先读它。
- [Ray 资源模型](https://docs.ray.io/en/latest/ray-core/scheduling/resources.html) —— 逻辑资源、分数资源与 CUDA_VISIBLE_DEVICES 的边界；写 num_gpus 小数前读它。
- [Ray 集群关键概念](https://docs.ray.io/en/latest/cluster/key-concepts.html) —— head 与 worker 的分工、Raylet 角色以及 autoscaler 只看逻辑需求的说明。
