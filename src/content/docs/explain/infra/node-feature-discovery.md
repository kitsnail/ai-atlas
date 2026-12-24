---
title: 节点标签从哪来：检测与贴标签分两个组件
description: 节点标签由两个组件分工写成：worker 检测硬件并发布 NodeFeature 对象，master 把它写成节点标签；Pod 靠标签选节点。
stage: seedling
sidebar:
  order: 2
---

训练任务要落在具备某类硬件的节点上，它在 Pod 的 `nodeSelector` 里写下一个标签。调度器只认节点上已经存在的标签，不会替它去检查硬件。所以标签得先有人把节点上有什么报告出来，再写到节点对象上。节点特性发现（Node Feature Discovery，NFD）就负责这件事，它把检测与改标签拆给两个组件。**标签不是手打的，是两个组件分工写上去的。**

检测一侧是 nfd-worker。它优先以 DaemonSet 运行，每个节点一个实例。检测按领域分成特征源，比如 CPU、外设互连（Peripheral Component Interconnect，PCI）、内核，每个源只管自己领域的特征。worker 的产出不是节点标签，而是为本节点创建或更新一个 NodeFeature 对象，把检测结果交给 API server。这时节点对象本身还没有变化，“硬件有没有这个特征”的答案只在 NodeFeature 里。

改标签一侧是 nfd-master。它连接 API server，监听 NodeFeature 对象，再把其中列出的标签写到 Node 对象上。它以 Deployment 运行，默认优先放在 master 节点上，找不到时放到工作节点。标签名取决于来源：内置特征源的标签带源名，形如 `feature.node.kubernetes.io/cpu-cpuid.AESNI`（示例）；local 与 custom 的标签按特征文件里写的名字使用。标签的命名空间由 NFD 控制，并非任意键都能写进节点：默认只写以 `feature.node.kubernetes.io/` 为前缀的键；超出这个前缀的键是否放行，取决于 master 侧的配置。

<figure class="atlas-figure">
  <img src="/diagrams/infra/node-feature-discovery.svg" alt="nfd-worker 写 NodeFeature，nfd-master 审核写入 Node 标签，kube-scheduler 读标签选节点" />
  <figcaption>图 1　worker 逐节点上报，master 集中写标签，scheduler 只读节点标签选节点。</figcaption>
</figure>

```bash
kubectl get nodefeatures -A
kubectl get node <节点名> --show-labels
```

第一条看 NodeFeature 对象是否存在，它属于 NFD 的 API 组，对象名按部署而定。第二条在输出的标签里找以 `feature.node.kubernetes.io/` 开头的键；两条都只读，找到了说明检测与改标签两段都走通了，找不到就回到上一段的断点。

**拆成两个组件的核心安全设计是 RBAC 最小权限隔离。** worker 以 DaemonSet 跑在每个工作节点上，只需写本节点的 `NodeFeature` 自定义资源，无权直接篡改集群的 `Node` 对象；master 以集中式 Deployment 运行，统一审核 `NodeFeature` 并把合法标签写入 `Node`。这样即使某个工作节点被攻破，攻击者也无法借 worker 权限随意改写集群节点标签。

标签也不是写一次就不管。worker 按 `core.sleepInterval` 重新检测，以 DaemonSet 运行时默认间隔是 60 秒。特征变化后，标签最多延迟一个间隔才出现或消失，这是官方示例给出的上限。所以硬件刚变化的那一分钟里，NodeFeature 可能已经更新，节点标签还没变，这是延迟，不是故障。

**标签缺或错，卡的位置取决于它断在哪一段。** 第一段，NodeFeature 没有出现：worker 没有跑起来、DaemonSet 没覆盖到该节点，或检测没有产出，改标签一侧根本没有输入。第二段，NodeFeature 有，节点标签没有：master 没有运行，或标签不在它允许的命名空间里。第三段，标签有，但 Pod 写的键与它不一致：Pod 停在 Pending，事件里只会说节点不满足选择器，不会说硬件缺失。第三种最容易被误读成“硬件没有”，其实只是标签名拼错。

**一句话复述。** worker 发布 NodeFeature，master 审核并写节点标签，调度器按标签选节点，症状出现在哪一段，断点就在哪一段。

**延伸阅读。**

- [Node Feature Discovery Architecture](https://kubernetes-sigs.github.io/node-feature-discovery/stable/deployment/architecture.html)：官方架构文档，说明 nfd-worker 与 nfd-master 的职责拆分与安全边界。
- [Kubernetes Assigning Pods to Nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/)：官方文档，说明 `nodeSelector` 与节点亲和性如何消费节点标签。
