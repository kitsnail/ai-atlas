---
title: 动态资源分配：申请从「要几块」改成「要什么样的设备」
description: Pod 不再数块数，而是引用一份写明设备条件的申领；Kubernetes 按设备属性匹配，调度器据此选节点。
stage: seedling
sidebar:
  order: 4
---

扩展资源（extended resource）的申请只问一个问题：要几块某个名字的设备。Pod 写 `nvidia.com/gpu: 1`，调度器对照节点的 allocatable 数够不够，够就放上去；[扩展资源的上报与分配](/explain/infra/what-is-extended-resource/)已经讲过这一步。这个问法在设备可以互换时没有毛病。动态资源分配（Dynamic Resource Allocation，DRA）要换的正是问法：Pod 不再写数量，改为说明它要什么样的设备，匹配的活交给 Kubernetes。

计数的前提是设备之间可以互换。同型号的几块卡，一个整数就描述完了需求；可训练任务若要某种显存规格，或两个容器要共享同一块卡，计数就不够用：整数不能附带条件，也不能让两个容器引用同一次分配。扩展资源不超卖、不共享，这些约束本身没错，代价是需求被压成了一个数字。

DRA 把需求拆到两个对象上。设备类（DeviceClass）由集群管理员定义，划出「这一类设备」的边界；资源申领（ResourceClaim）由工作负载提交者（应用或训练任务）在命名空间内声明，写明在哪个设备类里要几块，条件用通用表达式语言（Common Expression Language，CEL）按设备属性书写——两者分工对标 StorageClass 与 PVC。Pod 不写数量，只在 `resourceClaims` 里按名引用申领，容器再按名引用它。若每个 Pod 要各自独立的一份，改用申领模板（ResourceClaimTemplate），由控制器为每个 Pod 生成一份。

<figure class="atlas-figure">
  <img src="/diagrams/infra/dynamic-resource-allocation.svg" alt="节点驱动上报 ResourceSlice，kube-scheduler 读取切片做 CEL 匹配并回写 ResourceClaim，再将 Pod 调度到目标节点" />
  <figcaption>图 1　类划边界，申领写条件，调度器读切片匹配并回写分配结果，再绑到目标节点。</figcaption>
</figure>

申领写了要什么，还得知道集群里有什么。节点上的 DRA 驱动创建设备切片（ResourceSlice），把本节点同类设备及其属性报给集群。在调度周期（Filter/Score）内，`kube-scheduler` 的 DRA 插件直接读取各节点的 `ResourceSlice` 做 CEL 属性匹配；选定目标节点后，在预绑定（PreBind）阶段把分配结果写回 `ResourceClaim.status.allocation`，再由目标节点的 `kubelet` 通过 DRA 插件与 CDI 挂载设备。只读检查两类对象是否就位：

```bash
kubectl get deviceclasses
kubectl get resourceslices
```

看 DeviceClass 是否存在、ResourceSlice 是否有行。没有 ResourceSlice，说明驱动没有报设备，申领无从匹配，Pod 不会被放上任何节点。

这改变了「谁能调度到谁」的判断。扩展资源里，节点能不能接收 Pod 只看 allocatable 的整数：调度器知道这台还剩几个，不知道它们分别是什么。DRA 里，资格由两侧属性的交集决定：申领的条件要与切片里的设备属性对上，且设备所在节点能访问它，Pod 才能落在那里。资源不再绑在某个节点的数字上，而是绑在「条件、设备、节点」的关系上，调度器因此能比较属性，而不只是做减法。

边界有两条要记。其一，DRA 资源默认不支持抢占：正在占用的 Pod 不会被同样需要 DRA 资源的高优先级 Pod 抢走。其二，版本与并存边界：DRA 核心 `resource.k8s.io/v1` 在 Kubernetes v1.34 毕业 GA；集群内 DRA 与 Device Plugin 可以并存，但同一物理设备不能同时交给两边分配，以免造成双重记账冲突。

**一句话复述。** 管理员建 DeviceClass，工作负载写 ResourceClaim，驱动报 ResourceSlice，调度器在 Filter/Score 匹配属性、PreBind 回写分配结果，kubelet 再经 CDI 挂载。

**延伸阅读。**

- [Kubernetes Dynamic Resource Allocation](https://kubernetes.io/docs/concepts/scheduling-eviction/dynamic-resource-allocation/)：官方文档，介绍 DeviceClass、ResourceClaim、ResourceSlice 与调度流程。
- [KEP-4381: Structured Parameters for DRA](https://github.com/kubernetes/enhancements/tree/master/keps/sig-node/4381-dra-structured-parameters)：设计文档，详述调度器直接读切片匹配与 PreBind 回写时序。
