---
title: 第 5 站 KubeRay：节点变 Pod，三张 CRD 管三种生命周期
description: KubeRay 把每个 Ray 节点变成一个 Pod；RayCluster 管集群，RayJob 管一次性作业，RayService 管长期在线服务的升级。
stage: seedling
sidebar:
  order: 5
---

**你在哪。** 前四站讲的是一个 Ray 集群里面怎么运转：任务怎么调度、对象放在哪、故障怎么传播。这一站回答另一个问题：这套进程怎么装进 Kubernetes，装进去以后，三张自定义资源定义（Custom Resource Definition，CRD）该怎么选。一句话：三张 CRD 的区别只在被管对象的生命周期，operator 负责把三种声明翻译成 Pod。

<figure class="atlas-figure">
  <img src="/diagrams/ray/kuberay.svg" alt="KubeRay 结构图：上方三张 CRD（RayCluster、RayJob、RayService）经 KubeRay operator 创建并维护 Kubernetes 集群内的 Pod；head Pod 含 GCS、autoscaler sidecar 与 driver，多副本 worker Pod 含 worker 进程与对象存储；外部高可用 Redis 经 GCS FT 连到 GCS，图底标注 head 仍是单点。" />
  <figcaption>图 1　看的是三张 CRD 如何经同一个 operator 落成 Pod：上层分生命周期，下层分 head 与 worker；Redis 只挂在 GCS 一侧，head 仍是那一个点。</figcaption>
</figure>

**三件必须记住的事。** 一是 operator 与三张 CRD 的边界。KubeRay 是 Ray 官方支持的 Kubernetes operator，它监听自定义资源，替你把每个 Ray 节点变成一个 Pod。三张 CRD 按"谁的生命周期"划分：RayCluster 管集群本身，即 head 与 worker 的创建、伸缩和容错；RayJob 替你建一个 RayCluster，等就绪后提交一次作业，作业结束后决定是否回收这个集群，默认不删，重试默认为 0 次，每次重试都会新建一个 RayCluster（截至文档当前版本）；RayService 管一个 RayCluster 加上跑在它上面的 Serve 应用，配置变化时负责切换流量。

二是 head 与 worker group 的结构与镜像约束。RayCluster 有一个 head 组和若干 worker 组，每组的 Pod 模板完全相同，各自有 replicas、minReplicas 与 maxReplicas，所以一个集群可以同时有 CPU 组和 GPU 组。KubeRay 要求 Ray 容器是 containers 列表中的第一个，镜像里的 Ray 版本必须与 spec.rayVersion 一致。head 的 Service 由 operator 自动生成，名字是 RayCluster 名加 head-svc。

三是 autoscaler sidecar。设置 enableInTreeAutoscaling 后，operator 给 head Pod 注入一个 autoscaler sidecar，每个集群一份。它依据的是任务和 actor 声明的逻辑需求，而不是 Pod 的实际 CPU 占用。缩容时，autoscaler 降低 replicas，并把要删的 Pod 写进 workersToDelete（autoscaler 写入、operator 据此删 Pod 的字段）。空闲超过 idleTimeoutSeconds（默认 60 秒）的 worker 才会进入这条路径。worker 的 restartPolicy 必须设为 Never，V1 与 V2（KubeRay 的两代 autoscaler 实现）都如此。

选择规则只有一句：常驻集群、自己提交多个作业，选 RayCluster；跑完即停的批作业，选 RayJob；长期在线、要求升级不中断，选 RayService。

operator 装好后，只读地确认它已经就位：

```bash
kubectl get pods -n ray-system
```

健康的安装应显示一个 kuberay-operator Pod，READY 为 1/1、状态 Running。READY 不是 1/1 时，用 `kubectl describe pod` 看事件与容器状态。RayJob 跑完后，只读地查它的作业状态：

```bash
kubectl get rayjobs.ray.io <名> -o jsonpath='{.status.jobStatus}'
```

应看到 SUCCEEDED。

**代价与征兆。** head 是整个集群的单点。它上面运行着全局控制存储（Global Control Store，GCS），节点注册与集群状态都在这里。GCS 默认只存在内存里，head 一挂，集群状态就丢。开启 GCS 容错（GCS fault tolerance，GCS FT）后，GCS 状态写入外部高可用的 Redis（一个内存键值存储），GCS 重启时从 Redis 恢复。代价有两处：一是必须自己准备一套高可用 Redis，二是 head 本身没有变成多副本，挂掉之后仍要经历一次重启与恢复。删除集群时，KubeRay 还会跑一个 Job 去清理 Redis 里的键，这一步是尽力而为（best-effort），可以用环境变量 ENABLE_GCS_FT_REDIS_CLEANUP 关闭。征兆在 worker 一侧：head 挂掉后，worker 不随新 head 一起终止，而是等待重连，注入的超时是 600 秒，head 默认是 60 秒（截至文档当前版本）。

**容易走错的地方。** 一是以为 GCS FT 连 actor 状态一起保。它只保留 GCS 的状态，官方文档明确写明它不持久化 actor 的状态；actor 挂掉后的行为见[对象与故障](/explain/ray/object-store-and-faults/)。二是以为改了 CR 就会原地生效。RayService 改动 rayClusterConfig 时，KubeRay 会先新建一个 pending 状态的 RayCluster，就绪后把 head Service 的 selector 切过去，最后删掉旧集群；只改 serveConfigV2 则不触发集群升级，直接作用在现有集群上。官方排障页还写明，对 RayCluster 与 RayJob 的改动多数不会生效，只有 replicas 字段的变更受支持。

**一句话检验：** 一个团队每天要提交十几个互不相关的训练作业，它们共用同一个 GPU 池，应该选 RayCluster、RayJob 还是 RayService，理由是什么？

**一句话复述：** KubeRay 把每个节点变成 Pod，CRD 决定生命周期，autoscaler 在 head 里按逻辑需求增减 worker，GCS FT 把 GCS 的状态交给外部 Redis，head 仍是单点，只是重启后能从 Redis 恢复状态。

**延伸阅读。**

- [GCS Fault Tolerance](https://docs.ray.io/en/latest/kuberay/user-guides/gcs-ft.html) —— 前置条件（Ray 2.0.0+、KubeRay 1.3.0+）、Redis 配置与"不保留 actor 状态"的原文；要开启 GCS FT 前先读它。
- [Configuring Autoscaling](https://docs.ray.io/en/latest/kuberay/user-guides/configuring-autoscaling.html) —— enableInTreeAutoscaling、idleTimeoutSeconds 与 restartPolicy 的完整说明；调 autoscaler 前读它。
- [RayJob Quick Start](https://docs.ray.io/en/latest/kuberay/getting-started/rayjob-quick-start.html) —— 默认不删集群、重试会新建 RayCluster 的出处；选 RayJob 之前读它。

版本事实截至文档当前版本：GCS FT 需 Ray 2.0.0+ 与 KubeRay 1.3.0+；排障页建议避开 Ray 2.11.0 至 2.37.0；KubeRay 1.1.1 及以上推荐搭配 Ray 2.8.0 及以上，这是推荐而非硬要求。本页未给完整的版本对照表。
