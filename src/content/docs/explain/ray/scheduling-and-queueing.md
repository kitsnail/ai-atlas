---
title: 专题 调度与队列：Kueue 不是调度器
description: Kueue 决定 Ray 工作负载能不能开始，不选节点；batchScheduler 填的是 schedulerName，只能选 Pod 调度器，两者不在同一层。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
Kueue 管配额与准入，决定 Ray 作业**能不能开始**；`batchScheduler` 填的是 Pod 的 `schedulerName`，决定整组 Pod **能不能一起落到节点**。两者不在同一层，放行后 Pod 仍 Pending 应查第三层。
:::

<figure class="atlas-figure">
  <img src="/diagrams/ray/scheduling-layers.svg" alt="四层调度示意：用户先提交带队列标签且 suspend 为 true 的 Ray CR，经 Kueue 评估配额准入并将 suspend 置为 false 后，KubeRay operator 才创建 Head 与 Worker Pods，再交由 Pod 调度器绑定节点与 Ray 调度器放置 task。" />
  <figcaption>图 1　自上而下回答四个问题：能不能开始，起哪些 Pod，Pod 落哪，task 落哪。用户先交挂起的 CR，Kueue 放行后 operator 才建 Pod。</figcaption>
</figure>

## 四层各管一件事，Kueue 放行不等于节点放得下

多租户下，Ray 作业从提交到落地过四道关：

```text
挂起 CR (spec.suspend=true)
  → 1. Kueue：扣配额，置 suspend=false
  → 2. KubeRay：建 Head/Worker Pod，写 schedulerName
  → 3. Pod 调度器（Volcano/YuniKorn/Kai/scheduler-plugins）：成组调度与选节点
  → 4. Ray 调度器（DEFAULT/SPREAD）：放 task 与 actor
```

| 层 | 作用 | 代价与边界 | 线上失效信号 |
| --- | --- | --- | --- |
| **准入／队列（Kueue）** | 经 `kueue.x-k8s.io/queue-name`、ClusterQueue/LocalQueue 控 `spec.suspend` 整体放行 | 不选节点；不可复用 RayCluster，单 Workload ≤18 PodSet（17 worker 组） | Workload 未 Admitted；闲置 RayCluster 久占配额 |
| **声明／翻译（KubeRay）** | 将 RayCluster/RayJob CR 转成 Pod 并设 `schedulerName` | 不判节点余量；受版本门槛约束 | CR 已解挂但未建 Pod，或仍走 `default-scheduler` |
| **Pod 调度（批调度器）** | 绑定节点并实现成组调度（gang scheduling） | 需装对应调度器，各有版本与标签要求 | Kueue 已放行但 Pod 仍 Pending |
| **任务放置（Ray 调度器）** | 按 `DEFAULT`/`SPREAD` 放置 task 与 actor | 不管 Pod 何时启动 | Pod 已 Ready，task 因逻辑资源排队 |

版本门槛：RayJob/RayCluster 需 Kueue ≥0.6.0、KubeRay ≥1.1.0；RayService 需 Kueue ≥0.17.0、KubeRay ≥1.3.0。RayJob 须设 `shutdownAfterJobFinishes=true` 以释放配额。

## batchScheduler 只填 Pod 调度器，四个取值各有版本门槛

Kueue 官方明确指出「Kueue does not replace any existing Kubernetes components」。它只做整体准入，不替代调度器；`batchScheduler` 填的是 `schedulerName`，因此列表里不含 Kueue。

| 手段（batchScheduler） | 作用与成组机制 | 代价与版本限制 | 线上失效信号 |
| --- | --- | --- | --- |
| **volcano** | 写 `schedulerName=volcano`，建 `ray-<name>-pg` PodGroup，`minMember` 为期望副本数 + 1 | 需装 Volcano，RayJob 1.6+；插件控制器仅调谐 RayCluster 与 RayJob | 直接给 RayService 配顶层注解未生效，需在底层 RayCluster 层验证 |
| **yunikorn** | 靠 `ray.io/gang-scheduling-enabled=true` 与队列标签，建占位 Pod 做成组调度 | 1.2.2+ alpha；RayJob 1.6+；文档未写 Pod 的 `schedulerName` | 缺队列或开关标签，占位 Pod 未起导致非原子调度 |
| **kai-scheduler** | PodGrouper 自动做成组调度，需带 `kai.scheduler/queue` 标签 | 1.6+；RayJob `K8sJobMode` 不支持 | 缺 `kai.scheduler/queue` 标签导致 Pod 一直 Pending |
| **scheduler-plugins** | Pod 带 `scheduling.x-k8s.io/pod-group` 标签，由 PodGroup 实现成组调度 | 仅 single scheduler mode，1.4.0+；文档只写 RayCluster | 多调度器模式或非 RayCluster 场景下成组失效 |

## 别只看 webhook，三步只读命令确认集群接了哪一层

线上有 Kueue webhook 不等于启用了 Ray 集成，按三步只读核对：

```bash
kubectl get crd | grep -E 'kueue|volcano'
kubectl get deploy -n kuberay-system -o jsonpath='{.items[*].spec.template.spec.containers[*].args}'
```

1. **查组件与集成**：先看装了哪套 CRD，再查 Kueue 配置中 `integrations.frameworks` 是否含 `ray.io/rayjob`、`ray.io/raycluster`。
2. **查 operator 参数**：看 KubeRay operator args 是否带 `--enable-batch-scheduler` 或 `--batch-scheduler=<名>`；未配则走 `default-scheduler`。
3. **查资源实况**：交带 `kueue.x-k8s.io/queue-name` 的测试 CR，确认是否生成 `Workload` 且初始 `spec.suspend: true`，再核对 Pod 的 `schedulerName` 与 `PodGroup`。

## 按缺的能力选层，官方无 Kueue 加 Volcano 组合方案

下表按层推导而非官方推荐：先问缺配额排队还是缺成组调度，两者都缺再叠加并在测试集群验证交互。

| 约束 | 先配什么 | 理由 |
| --- | --- | --- |
| 只要配额与排队，不要整组起 | Kueue 加队列标签，`batchScheduler` 留默认 | 准入归 Kueue，无需替换 Pod 调度器 |
| 需要 head 与 worker 整组同时起 | Kueue 加 Volcano 或 Kai | 准入归 Kueue，成组归 Pod 调度器；官方无此组合方案 |
| 只要成组调度，不要 Kueue 配额 | `batchScheduler` 选 `volcano`、`kai-scheduler` 等 | 只解决 Pod 层的成组调度 |
| RayService 要成组调度 | 在底层 RayCluster 层验证 Volcano 配置 | 插件控制器仅调谐 RayCluster 与 RayJob |
| 已有 Volcano 或 Kai 队列 | 先复用现有队列与优先级 | 避免两套配额语义并存 |

:::caution[四个最容易踩的调度误判]
- **把 Kueue 写进 `batchScheduler` 或把配额当节点容量** → Kueue 不选节点，配额够不代表物理节点装得下，落点靠第三层 Pod 调度器。
- **看见 Kueue webhook 就以为 Ray 已受管** → 必须核对 `integrations.frameworks`、队列标签与 `Workload` 状态。
- **直接给 RayService 配 Volcano 顶层注解** → KubeRay Volcano 插件控制器仅调谐 RayCluster 与 RayJob，RayService 需在底层 RayCluster 层验证。
- **忘了清理闲置 RayCluster 或漏设 `shutdownAfterJobFinishes=true`** → RayCluster 存在即占配额，RayJob 不设自动关停会无法按预期收尾。
:::

**一句话复述。** Kueue 决定能不能开始，`batchScheduler` 决定 Pod 能不能一起起来，Ray 的 `DEFAULT` 决定 task 落在哪个节点。

**自检：一个已设队列标签的 RayJob 已经被 Kueue 放行，但 Pod 仍 Pending，先查哪一层，并说明为什么？**

<details>
<summary>核对思路</summary>

先查第三层（Pod 调度器）。Kueue 放行仅代表配额准入并置 `spec.suspend=false`，不保节点容量；Pod Pending 多卡在物理余量不足、成组调度（gang scheduling）条件未满足或必填标签缺失。

</details>

下一站：[附录 三条路线与术语速查](/explain/ray/appendix/)——按问题跳站复盘调用、扩缩容与 CRD 选型。

**延伸阅读。**

- [Kueue 概览](https://kueue.sigs.k8s.io/docs/overview/) —— 「does not replace any existing Kubernetes components」的出处，确认 Kueue 边界。
- [Ray 文档：Kueue 集成](https://docs.ray.io/en/latest/cluster/kubernetes/k8s-ecosystem/kueue.html) —— 与 Kueue 配合时 KubeRay 侧不需要 `batchScheduler` 设置。
