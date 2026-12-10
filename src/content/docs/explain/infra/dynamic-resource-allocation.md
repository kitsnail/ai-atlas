---
title: 动态资源分配：申请从「要几块」改成「要什么样的设备」
description: Pod 不再数块数，而是引用一份写明设备条件的申领；Kubernetes 按设备属性匹配，调度器据此选节点。
stage: seedling
---

扩展资源（extended resource）的申请只问一个问题：要几块某个名字的设备。Pod 写 `nvidia.com/gpu: 1`，调度器对照节点的 allocatable 数够不够，够就放上去；[扩展资源的上报与分配](/explain/infra/what-is-extended-resource/)已经讲过这一步。这个问法在设备可以互换时没有毛病。动态资源分配（Dynamic Resource Allocation，DRA）要换的正是问法：Pod 不再写数量，改为说明它要什么样的设备，匹配的活交给 Kubernetes。

计数的前提是设备之间可以互换。同型号的几块卡，一个整数就描述完了需求；可训练任务若要某种显存规格，或两个容器要共享同一块卡，计数就不够用：整数不能附带条件，也不能让两个容器引用同一次分配。扩展资源不超卖、不共享，这些约束本身没错，代价是需求被压成了一个数字。

DRA 把需求拆到两个对象上。设备类（DeviceClass）由设备驱动与集群管理员定义，划出「这一类设备」的边界。资源申领（ResourceClaim）由运维者创建，写明在哪个设备类里要几块，条件用通用表达式语言（Common Expression Language，CEL）按设备属性书写。Pod 不写数量，只在 `resourceClaims` 里按名字引用申领，容器再按名引用它。若每个 Pod 要各自独立的一份，改用申领模板（ResourceClaimTemplate），由 Kubernetes 为每个 Pod 生成一份。类管供给的边界，申领管具体的要求，两者谁都不替对方写。

<figure class="atlas-figure">
  <img src="/diagrams/infra/dynamic-resource-allocation.svg" alt="设备类、资源申领、Pod 与申领模板的引用关系，左侧是驱动报上来的资源切片" />
  <figcaption>图 1　谁引用谁：类划边界，申领写条件，切片由驱动报上来。</figcaption>
</figure>

申领写了要什么，还得知道集群里有什么。驱动在集群里创建设备切片（ResourceSlice），每个切片描述同一个驱动管理的一组同类设备中的一台或多台，连同它们的属性报给 Kubernetes。对每个待调度的 Pod，Kubernetes 检查其引用的申领，在切片里找满足全部条件的设备，再把分配结果写回申领。匹配的结果落在申领上，调度器之后才能把 Pod 放到能访问那块设备的节点。只读检查两类对象是否就位：

```bash
kubectl get deviceclasses
kubectl get resourceslices
```

看 DeviceClass 是否存在、ResourceSlice 是否有行。没有 ResourceSlice，说明驱动没有报设备，申领无从匹配，Pod 不会被放上任何节点。

这改变了「谁能调度到谁」的判断。扩展资源里，节点能不能接收 Pod 只看 allocatable 的整数：调度器知道这台还剩几个，不知道它们分别是什么。DRA 里，资格由两侧属性的交集决定：申领的条件要与切片里的设备属性对上，且设备所在节点能访问它，Pod 才能落在那里。资源不再绑在某个节点的数字上，而是绑在「条件、设备、节点」的关系上，调度器因此能比较属性，而不只是做减法。

边界有两条要记。其一，DRA 资源不支持抢占：正在占用的 Pod 不会被同样需要 DRA 资源的高优先级 Pod 抢走。其二，版本前提：本页按官方文档记的稳定版本是 v1.35，使用任务页要求的服务端门槛是 v1.34，比稳定版本低，以官方为准。DRA 与设备插件（把节点上的设备报成可分配资源名的组件）是替代还是并存，官方没有说，本页不下判断。

**一句话复述。** Pod 不再数块数，只引用一份申领；设备类划边界，申领写条件，驱动报属性，Kubernetes 匹配并回写，调度器据此选节点。

来源：chip-to-cluster 的对应页面与正文引用的官方文档。
