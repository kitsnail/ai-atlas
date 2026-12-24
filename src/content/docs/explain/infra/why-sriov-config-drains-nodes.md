---
title: 配置 VF 为什么要排水，甚至重启节点
description: 改 VF 会碰到正在用它的 Pod：先让 Pod 让开，必要时重启让内核重新认设备；重启次数按 generation 计，反复 apply 不会清零。
stage: budding
sidebar:
  order: 15
---

:::note[核心结论]
改 `SriovNetworkNodePolicy` 会重建或重置正在被 Pod 使用的 VF 设备。**operator 默认先节点级排水让设备空出来，涉及内核参数或固件层改动再整机重启**；重启上限按 NodeState `generation` 计数，反复 apply 不会清零。
:::

## 改 VF 配置会重置在用设备，operator 默认执行节点级排水

策略变化后，数量变了要重建 VF，驱动或接口状态变了要 reset 接口。正在使用这些 VF 的 Pod 会当场失去设备导致数据面断流，因此 operator 动手前必须先迁走工作负载。

`sriov-network-operator`（v1.7.0）变更 VF 数量、驱动或 MTU 时，默认执行**节点级 cordon + drain**：驱逐节点上所有常规工作负载 Pod，跳过 DaemonSet 与静态 Pod，而不是只驱逐请求了 SR-IOV 资源的 Pod。

若改动触及内核参数或固件层 VF 配置（例如 Mellanox 网卡改 TotalVfs、启用 SR-IOV），节点级排水之后还会触发整机重启。只有在 `SriovOperatorConfig` 设置 `disableDrain: true` 时才会跳过自动驱逐，由运维自行保证无进程占用网卡。

| 路径/模式 | 触发与作用 | 驱逐范围与代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **节点级排水** | 改 VF 数量、驱动或 MTU，先腾空设备 | 节点级 cordon + drain（常规 Pod，跳过 DaemonSet/静态 Pod） | `syncStatus` 久停 `InProgress`、PDB 报 429 |
| **排水 + 整机重启** | 改内核参数、固件层 VF（如 Mellanox TotalVfs） | 先节点级 drain，再整机重启重认设备 | 反复重启直至 `RebootLimitReached` |
| **`disableDrain: true`** | 跳过自动驱逐，直接下发主机配置 | 不驱逐 Pod，但在用 VF 被重置会直接断网 | 业务 Pod 突发丢包或接口消失 |

## 排水走 Eviction API，PDB 拒驱与长宽限期会让 InProgress 久等

drain 不会暴力删 Pod，而是严格走 Kubernetes 驱逐流程，任何一步被阻塞都会让节点长期停在 `InProgress`：

```text
1. cordon 节点：标记不可调度，阻止新 Pod 落入
2. 逐个 Eviction：尊重 PDB 与 terminationGracePeriodSeconds（默认 30 秒）
3. 遇 PDB 拒绝：API 返回 429（Too Many Requests）→ drain 周期性重试，直到所有 Pod 终止或超时
```

当 `InProgress` 久卡不动时，先用两条只读命令分清是在等 PDB/宽限期还是在等机器重启：

```bash
kubectl get pdb -A
kubectl get events -n sriov-network-operator --sort-by='.lastTimestamp'
```

第一条核对是否有 PDB 把可用副本卡死（`ALLOWED DISRUPTIONS` 为 `0`）；第二条按时间倒序查看 operator 事件，确认驱逐是否持续 429 重试或已触发重启相关事件。

## 重启上限按 NodeState generation 计数，反复 apply 不会清零

重启机制还有一道防死循环闸门：每当 operator 更新该节点 `SriovNetworkNodeState`（NodeState）的 spec，其 `generation` 加一；同一 `generation` 内最多允许重启 **5 次**。

超过 5 次后，operator 直接把 `syncStatus` 置为 `Failed` 并发出 `RebootLimitReached` 事件。该计数只在整次 apply 成功后清零。

重复 `kubectl apply` 同一份未修改的 Policy 不会产生新的 NodeState `generation`，重启计数也不会重置，只会继续撞上限；必须修改 spec 产生新 `generation` 才能重新计数。这也正是 runbook 将本操作标为 `risk: high` 的原因——影响面由 `nodeSelector` 决定，首次变更务必先在非生产节点验证。

:::caution[三个最容易踩的排水与重启误判]
- **以为改 VF 只会驱逐用了 SR-IOV 资源的 Pod** → `sriov-network-operator`（v1.7.0）默认执行节点级 drain，同节点上所有常规工作负载 Pod 都会被驱逐（仅跳过 DaemonSet 与静态 Pod）。
- **节点报 `RebootLimitReached` 后反复 apply 同一份 Policy 试图重试** → spec 未变不增加 `generation`，计数不会清零；应先排障并修改 spec 触发新 `generation`。
- **看到 `InProgress` 卡死就以为是网卡驱动死锁** → 常见根因是 PDB 返回 429 阻断 Eviction API，或某 Pod 的 `terminationGracePeriodSeconds` 过长，应先查 PDB 与事件。
:::

**一句话复述。** 先节点级排水让设备空出来，必要时重启让内核重新认设备；重启按 NodeState `generation` 计数（上限 5 次），反复 apply 不会清零。

**自检：某节点在应用新的 Mellanox TotalVfs 策略时，NodeState 的 `syncStatus` 变成了 `Failed`，事件里出现 `RebootLimitReached`。直接再次执行 `kubectl apply -f policy.yaml` 能恢复重试吗？为什么？**

<details>
<summary>核对思路</summary>

不能。同一 `generation` 最多重启 5 次，计数仅在整次 apply 成功后清零；重复 apply 同一份未改动的 Policy 不会让 NodeState 的 `generation` 加一，计数不重置。须先查明重启失败原因，再修改 spec 产生新 `generation`。

</details>

上一站：[SR-IOV operator 的控制面](/explain/infra/sriov-operator-control-plane/)——回看 Policy、NodeState 与 config daemon 的读写分工。

**延伸阅读。**

- [SR-IOV Network Operator Node Drain & Parallel Config](https://github.com/k8snetworkplumbingwg/sriov-network-operator/blob/master/doc/parallel-node-config.md) —— 官方文档，说明排水策略、并行配置与 `disableDrain` 选项。
- [Kubernetes Safely Drain a Node](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/) —— 官方文档，说明 cordon、Eviction API 与 PDB 的交互行为。
