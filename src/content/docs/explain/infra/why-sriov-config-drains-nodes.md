---
title: 配置 VF 为什么要排水，甚至重启节点
description: 改 VF 会碰到正在用它的 Pod：先让 Pod 让开，必要时重启让内核重新认设备；重启次数按 generation 计，反复 apply 不会清零。
stage: seedling
---

改一条 `SriovNetworkNodePolicy`，表面只是换个数字，实际动的是正在被使用的设备：VF 可能已经分给了 Pod，驱动可能要被重新加载，某些网卡甚至要重启才能让固件重新认设备。所以 operator 在动手前先让 Pod 让开——这就是排水（drain）；有些改动排水不够，还得重启。两条路径，加上一道重启次数上限，构成这条高危操作的完整约束。

先说为什么会碰到正在运行的 Pod。策略变化后，operator 要改节点上的 VF 配置：数量变了要重建 VF，驱动或接口状态变了要 reset 接口。正在用这些 VF 的 Pod 会当场失去设备，数据面直接断。与其让业务在半路掉线，不如先把它迁走，这就是排水的目的。

排水与重启的分界，看改的是什么。只改 VF 或接口状态，属于只需要排水的路径：operator 只驱逐请求了 SR-IOV 资源的 Pod，节点上其他业务不动。改到内核参数，或改到固件层的 VF 配置（例如 Mellanox 网卡改 TotalVfs、启用 SR-IOV），就必须重启：重启会带走节点上所有 Pod，所以这一路径驱逐全部 Pod，而且重启之前一定会先排水。

drain 在等什么？它先把节点标记为不可调度，阻止新 Pod 上来，然后对每个 Pod 发起驱逐。驱逐走的是 Eviction API，不是直接删除：它尊重 PodDisruptionBudget（PDB）和 `terminationGracePeriodSeconds`（默认 30 秒），并且要等到 Pod 真正终止才算完。PDB 不允许时，驱逐被 API 以 429（Too Many Requests）拒绝，drain 会周期性重试，直到所有 Pod 终止或超时。

所以 `InProgress` 卡住时，先分清是在等人还是在等机器。查 PDB 有没有把可用副本卡死、有没有 Pod 的终止宽限期特别长——这两类都会让驱逐一直重试。这一步是只读的：

```bash
kubectl get pdb -A
kubectl get events -n sriov-network-operator --sort-by='.lastTimestamp'
```

重启还有一道闸。每当 operator 更新这台节点的 `SriovNetworkNodeState`（下称 NodeState）spec，它的 generation 就加一；operator 在同一 generation 内最多重启 5 次，超过就把 `syncStatus` 置为 `Failed`，并发 `RebootLimitReached` 事件。计数只在整次 apply 成功后清零，而反复 apply 同一份 policy 不会产生新 generation，计数也不会重置——所以重复 apply 只会重复撞上限。改 spec 产生新 generation，才是重新计数的入口。

| 路径 | 触发 | 驱逐范围 | 卡住时看什么 |
| --- | --- | --- | --- |
| 排水 | 改 VF 或接口状态 | 只用 SR-IOV 的 Pod | PDB、长终止 Pod |
| 重启 | 内核参数、固件层 VF | 节点全部 Pod（重启前先排水） | 同上，加上 `RebootLimitReached` 事件 |

一句话复述：先排水让设备空出来，必要时重启让内核重新认设备；重启按 generation 计数，反复 apply 不会清零。这也是 runbook 把这一步定成 `risk: high` 的原因：影响面由 `nodeSelector` 决定，第一次只在非生产节点上验证。operator 控制面的分工见[前一页](/explain/infra/sriov-operator-control-plane/)；来源：operator v1.7.0 的 parallel-node-config 设计文档、daemon 与 plugin 源码、Kubernetes 驱逐与 drain 文档，核对日期为 2026-12-05。
