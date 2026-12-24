---
title: 附录 三条路线与术语速查
description: 调用经过哪些对象、autoscaler 该扩不扩、三张 CRD 怎么选，三个问题各走哪几站，每条附一个自检问题和一条只读命令。
stage: seedling
sidebar:
  order: 99
---

附录不按顺序读，按问题跳站。每条路线只走能回答它那个问题的站，并说明跳过哪几站。下面的命令都是站点页里已经出现过的只读命令，输出形态以各站正文的描述为准。

<figure class="atlas-figure">
  <img src="/diagrams/ray/diagnostic-routes.svg" alt="Ray 三条诊断路线：五个站依次为编程模型、运行时与调度、对象与故障、四个库、KubeRay。路线 A 从站 1 跳到站 3，查调用经过哪些对象；路线 B 从站 2 跳到站 5，看 autoscaler 该扩不扩；路线 C 从站 5 跳到站 4，判断三张 CRD 怎么选。" />
  <figcaption>图 1　三条路线各跳一段，只连起回答问题所需的站；编号仍是阅读顺序，附录则按问题跳站。</figcaption>
</figure>

## 路线 A　调用经过哪些对象：站 1 → 站 3

先读站 1，弄清 `.remote()` 为什么立即返回 ObjectRef（对象引用），以及 task（无状态的远程函数调用）与 actor（有状态的远程类实例）在故障后的处理有何不同。再读站 3，看结果存在哪里、谁记着引用、owner（创建对象的一方）挂掉之后对象怎样。

自检问题：owner 挂掉之后，手里的 ObjectRef 还能 `ray.get` 吗？能说出原因，两站的对象就接上了。

```bash
ray status && ray summary tasks
```

再结合 driver 或 worker 日志检索 `OwnerDiedError`，即可核对任务与对象 owner 是否存活；看对象存储占用可辅以 `ray memory --stats-only`。

不看站 2、站 4、站 5。这条路线只关心对象的生命周期，与调度和生态库无关。

## 路线 B　autoscaler 该扩不扩：站 2 → 站 5

先读站 2，理解调度与 autoscaler（自动扩缩容组件）只看声明的逻辑资源，而不是 CPU 的实际忙闲。再读站 5 的 autoscaler 段，看它以 sidecar（与主容器同 Pod 的辅助容器）形式运行在 head 里，以及空闲超过 idleTimeoutSeconds 的 worker 怎样被缩容。

自检问题：一个 Pod 实际很忙，但声明的资源没有缺口，autoscaler 会因此扩容吗？能答出不会，并说明它看的是声明，这条路线就走通了。

```bash
kubectl describe pod <pod名> -n <命名空间>
```

不看站 1、站 3、站 4。扩缩容的判断不依赖对象存储，也不依赖库的语义。

## 路线 C　三张 CRD 怎么选：站 5 → 站 4

先读站 5，按被管的对象区分三张自定义资源定义（CRD）：RayCluster 管集群本身，RayJob 管一次性作业，RayService 管长期在线的服务。再读站 4 的 Serve 段与 Train 段，对照在线入口与 checkpoint（训练状态的存档点）恢复两种需求，判断负载是跑完即停，还是一直在线。

自检问题：训练任务中断后要从 checkpoint 续跑，还是在线入口要持续接收请求？前者倾向 RayJob，后者倾向 RayService。能说出理由，选型就对上了。

```bash
kubectl get rayjobs.ray.io <名> -n <命名空间> -o jsonpath='{.status.jobDeploymentStatus} {.status.jobStatus}{"\n"}'
```

不看站 1 与站 3。选哪种 CRD 只取决于外层生命周期，对象语义不影响这一步。

## 术语速查

只收正文出现过、第一次遇到会挡路的词；每条一句话，定义与对应站点页一致。

| 术语 | 一句话定义 |
| --- | --- |
| ObjectRef | `.remote()` 立即返回的引用，既是结果的未来值，也是远程对象的标识 |
| task | 无状态的远程函数调用，跑完即走，默认对系统故障自动重试 |
| actor | 有状态的远程类实例，状态留在专属 worker 进程里，默认崩溃后不重启 |
| placement group | 以 bundle 为单位原子预留资源的组，放不下则整组都不预留 |
| GCS | 全局控制存储，记录集群状态，默认只在内存里，挂掉则整个集群失败 |
| owner | 创建对象引用的 task 或 actor；它挂掉后，名下对象的引用失效，`ray.get` 抛 `OwnerDiedError` |
| autoscaler | 自动扩缩容组件，只按任务与 actor 声明的逻辑需求增减节点 |
| CRD | 自定义资源定义；KubeRay 用三种 CRD 分别管集群、一次性作业与长期服务 |
| GCS FT | GCS 容错，把 GCS 状态写入外部 Redis，重启后恢复，但不保留 actor 状态 |
| lineage | 血缘，记下生成对象的 task；owner 进程存活但对象副本丢失时可据此重新执行上游 task 重建（owner 自身挂掉则抛 `OwnerDiedError`） |
