---
title: 第 5 站 KubeRay：节点变 Pod，三张 CRD 管三种生命周期
description: KubeRay 把每个 Ray 节点变成一个 Pod；RayCluster 管集群，RayJob 管一次性作业，RayService 管长期在线服务的升级。
stage: budding
sidebar:
  order: 5
---

:::note[核心结论]
KubeRay 把每个 Ray 节点变成一个 Pod，三张 CRD 只按被管对象的生命周期划分：`RayCluster` 管常驻集群、`RayJob` 管批作业、`RayService` 管在线服务升级；GCS FT 借外部 Redis 恢复状态，但 head 仍是单点。
:::

<figure class="atlas-figure">
  <img src="/diagrams/ray/kuberay.svg" alt="KubeRay 结构图：上方三张 CRD（RayCluster、RayJob、RayService）经 KubeRay operator 创建并维护 Kubernetes 集群内的 Pod；head Pod 含 GCS、autoscaler sidecar 与 driver，旁注 RayJob 默认 K8sJobMode 由独立 Submitter Job Pod 提交 driver；多副本 worker Pod 含 worker 进程与对象存储；外部高可用 Redis 经双向箭头连到 GCS，图底标注 head 仍是单点。" />
  <figcaption>图 1　看的是三张 CRD 如何经同一个 operator 落成 Pod：上层分生命周期，下层分 head 与 worker；Redis 与 GCS 双向同步，head 仍是那一个点。</figcaption>
</figure>

## 三张 CRD 只按生命周期划分，底层都由 operator 落成 Pod

KubeRay 是 Ray 官方 Kubernetes operator，把三张自定义资源定义（CRD）翻译为集群内的 head 与 worker Pod，选型规则只有一句：

```text
RayCluster ──→ 常驻集群、多作业共用：管 head 与 worker 组（replicas / minReplicas / maxReplicas）
RayJob     ──→ 跑完即停的批作业：自动建集群 + 默认 K8sJobMode 独立 Submitter Job Pod 提交（默认不删集群、重试 0 次、每次重试新建集群）
RayService ──→ 长期在线且零停机升级：管 RayCluster + Serve 应用，改集群配置时蓝绿切流
```

一个 RayCluster 含 1 个 head 组和若干异构 worker 组（可同时配 CPU 组与 GPU 组），head Service 自动命名为 `<集群名>-head-svc`。容器有两条硬约束：Ray 容器必须在 `containers` 列表第一位，镜像内 Ray 版本须与 `spec.rayVersion` 一致。

## 扩缩容看逻辑缺口，GCS FT 借外部 Redis 保状态但不消灭单点

开启 `enableInTreeAutoscaling` 后，operator 向 head Pod 注入 autoscaler sidecar，按任务与 actor 的逻辑需求增减 worker；空闲超 `idleTimeoutSeconds`（默认 60 秒）的 Pod 会写入 `workersToDelete` 触发回收，V1 与 V2 均要求 worker `restartPolicy: Never`。

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **RayJob 回收与重试** | 建集群跑作业，结束后按配置决定是否删集群 | 默认不删集群；重试默认 0 次且每次重试新建 RayCluster | 作业结束集群残留，或重试反复拉起新集群 |
| **autoscaler sidecar** | 在 head 内按逻辑需求增减 worker 副本 | 忽略 Pod 实际 CPU 占用，依赖 K8s 底层节点供给 | 逻辑积压才扩，或 `workersToDelete` 堆积删不掉 |
| **GCS FT（外部 Redis）** | 将 GCS 状态实时持久化到高可用 Redis，head 重启读回 | 须自备高可用 Redis；head 仍是单点，重启存在恢复窗口 | worker 等待重连（注入超时 600 秒，head 默认 60 秒） |
| **Redis 清理 Job** | 删集群时尽力而为（best-effort）清理 Redis 键 | 清理不保证成功，可用 `ENABLE_GCS_FT_REDIS_CLEANUP` 关闭 | 删集群后 Redis 留脏键或清理 Job 失败 |

## 现场只读核对 operator 就绪态与 RayJob 双状态字段

operator 装好后，先只读确认它已就位：

```bash
kubectl get pods -n ray-system
```

健康安装应显示 1 个 `kuberay-operator` Pod，READY 为 `1/1` 且状态为 `Running`；否则用 `kubectl describe pod` 查事件与容器状态。

RayJob 运行后，只读查看它的部署与执行结果：

```bash
kubectl get rayjobs.ray.io <名> -n <命名空间> -o jsonpath='{.status.jobDeploymentStatus} {.status.jobStatus}{"\n"}'
```

判读需结合两列：`jobDeploymentStatus` 反映 KubeRay 侧生命周期（`Initializing`、`Running`、`Complete`），`jobStatus` 反映作业结果（`SUCCEEDED`、`FAILED`）；正常跑完应看到 `Complete SUCCEEDED`。

:::caution[三个最容易踩的 KubeRay 误判]
- **以为 GCS FT 连 actor 状态一起保** → 它只持久化 GCS 状态，官方明确不保留 actor 状态；actor 崩溃行为见[对象与故障](/explain/ray/object-store-and-faults/)。
- **以为改了 RayService 配置就一定原地生效** → 改 `rayClusterConfig` 会新建 pending 集群、就绪后切 head Service selector 再删旧集群；只改 `serveConfigV2` 才原地生效。
- **以为 RayCluster 所有字段都能动态热更** → 控制器动态调谐 `replicas`、`minReplicas`/`maxReplicas`、`suspend`、`workersToDelete`；镜像与资源规格等 Pod 模板变更通常需滚动重建或借 RayService 蓝绿切换。
:::

**一句话复述。** KubeRay 把每个节点变成 Pod，CRD 决定生命周期，autoscaler 在 head 里按逻辑需求增减 worker，GCS FT 把 GCS 状态交给外部 Redis，head 仍是单点，只是重启后能恢复状态。

**自检：一个团队每天要提交十几个互不相关的训练作业，它们共用同一个 GPU 池，应该选 RayCluster、RayJob 还是 RayService？**

<details>
<summary>核对思路</summary>

选 `RayCluster`。这批作业共用同一个常驻 GPU 池且需反复提交多个独立作业，属于常驻集群模式；`RayJob` 适合单次批作业跑完即停（重试还会新建集群），`RayService` 则用于长期在线 Serve 服务的无中断升级。

</details>

下一站：[专题 调度与队列：Kueue 不是调度器](/explain/ray/scheduling-and-queueing/)——集群装进 Kubernetes 后，看多租户作业如何排队以及整组调度（gang scheduling）发生在哪一层。

**延伸阅读。**

- [GCS Fault Tolerance](https://docs.ray.io/en/latest/kuberay/user-guides/gcs-ft.html) —— 前置条件（Ray 2.0.0+、KubeRay 1.3.0+）、Redis 配置与"不保留 actor 状态"的原文；要开启 GCS FT 前先读它。
- [Configuring Autoscaling](https://docs.ray.io/en/latest/kuberay/user-guides/configuring-autoscaling.html) —— enableInTreeAutoscaling、idleTimeoutSeconds 与 restartPolicy 的完整说明；调 autoscaler 前读它。
- [RayJob Quick Start](https://docs.ray.io/en/latest/kuberay/getting-started/rayjob-quick-start.html) —— 默认不删集群、重试会新建 RayCluster 的出处；选 RayJob 之前读它。
