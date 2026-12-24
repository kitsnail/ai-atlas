---
title: 动态资源分配：申请从「要几块」改成「要什么样的设备」
description: Pod 不再数块数，而是引用一份写明设备条件的申领；Kubernetes 按设备属性匹配，调度器据此选节点。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
动态资源分配（DRA）把资源申请从「按整数数块数」升级为「按属性写条件」：调度器直接读 `ResourceSlice` 做 CEL 匹配，选定节点后回写 `ResourceClaim`，再由 kubelet 经 CDI 挂载。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/dynamic-resource-allocation.svg" alt="节点驱动上报 ResourceSlice，kube-scheduler 读取切片做 CEL 匹配并回写 ResourceClaim，再将 Pod 调度到目标节点" />
  <figcaption>图 1　类划边界，申领写条件，调度器读切片匹配并回写分配结果，再绑到目标节点。</figcaption>
</figure>

## 扩展资源只做整数减法，DRA 改用属性交集匹配设备

[扩展资源](/explain/infra/what-is-extended-resource/)适合完全可互换的同型号硬件：Pod 写 `nvidia.com/gpu: 1`，调度器只看节点 `allocatable` 的整数够不够，既不能附带显存规格条件，也不能让两个容器共享同一次分配。

DRA 把需求与供给解耦，让调度器在「条件、设备、节点」的关系上做属性匹配，而不只是做减法：

```text
1. 划边界与报供给：管理员建 DeviceClass；节点 DRA 驱动上报本机设备及属性为 ResourceSlice
2. 写条件与引用：工作负载建 ResourceClaim（或 ResourceClaimTemplate），用 CEL 写属性条件，Pod 按名引用
3. 匹配与回写：kube-scheduler 在 Filter/Score 读 ResourceSlice 匹配 CEL，PreBind 回写 ResourceClaim.status.allocation
4. 节点挂载：目标节点 kubelet 通过 DRA 插件与 CDI 将已分配设备挂进容器
```

## DRA 把供给、分类与申领拆给四个核心对象

`DeviceClass` 与 `ResourceClaim` 的分工对标 StorageClass 与 PVC：管理员划定设备类边界，提交者在命名空间内写明要几块及通用表达式语言（CEL）过滤条件；若每个 Pod 需要独立一份，改用 `ResourceClaimTemplate` 由控制器按 Pod 生成。

| 机制 / 对象 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **DeviceClass** | 集群级对象，划出「哪一类设备」边界 | 需集群管理员预先维护类定义 | 提交申领时找不到对应设备类 |
| **ResourceClaim / Template** | 命名空间内声明数量与 CEL 属性条件，供 Pod 引用 | 写法比整数配额复杂，需理解 CEL 表达式 | Pod 因申领未绑定一直停在 Pending |
| **ResourceSlice** | 节点 DRA 驱动上报同类设备及其属性清单 | 驱动故障会导致全节点设备不可见 | `resourceslices` 为空，申领无从匹配 |
| **PreBind 回写 + CDI 挂载** | 调度器回写 `status.allocation`，kubelet 经 CDI 装配 | 强依赖节点侧 DRA 驱动与 CDI 链路 | 已调度却卡在容器创建阶段 |

## 排障先核对 DeviceClass 与 ResourceSlice 是否就位

用两条只读命令检查集群里的设备分类与节点供给是否已经上报：

```bash
kubectl get deviceclasses
kubectl get resourceslices
```

先看目标 `DeviceClass` 是否存在，再看 `ResourceSlice` 是否有对应节点与设备行。若 `ResourceSlice` 为空，说明节点 DRA 驱动没有报出设备，申领无从匹配，Pod 不会被放上任何节点。

## 上线 DRA 前必须守住抢占与并存两条边界

DRA 核心 API `resource.k8s.io/v1` 已在 Kubernetes v1.34 毕业 GA，但集群落地时仍有两条硬边界必须记牢：

- **默认不支持抢占**：正在占用 DRA 设备的 Pod，不会被同样申请 DRA 资源的高优先级 Pod 抢走。
- **并存不共卡**：集群内 DRA 与 Device Plugin 可以同时运行，但同一块物理设备绝不能同时交给两边分配，否则会引发双重记账冲突。

:::caution[三个最容易踩的 DRA 认知误判]
- **以为 DRA 会把设备分配全权外包给节点驱动** → 调度匹配由 `kube-scheduler` 在 Filter/Score 直接读 `ResourceSlice` 完成，并在 PreBind 写回 `ResourceClaim.status.allocation`。
- **把高优先级任务塞进 DRA 池指望抢占低优任务** → DRA 资源默认不支持抢占，高优 Pod 会持续等待而不会驱逐已占用设备的 Pod。
- **在同一块物理卡上同时开 Device Plugin 和 DRA 驱动** → 两边各自记账互不知情，会把同一物理设备分给两个 Pod 导致冲突。
:::

**一句话复述。** 管理员建 DeviceClass，工作负载写 ResourceClaim，驱动报 ResourceSlice，调度器在 Filter/Score 匹配属性、PreBind 回写分配结果，kubelet 再经 CDI 挂载。

**自检：Pod 引用的 `ResourceClaim` 一直无法绑定且 Pod 停在 Pending，执行 `kubectl get deviceclasses` 有记录，但 `kubectl get resourceslices` 为空，根因是什么？**

<details>
<summary>核对思路</summary>

集群里缺少节点侧 DRA 驱动上报的 `ResourceSlice`，调度器在 Filter/Score 阶段看不到任何可匹配的设备属性，因此无法选出目标节点并回写 `ResourceClaim.status.allocation`。应排查节点 DRA 驱动 Pod 是否正常运行。

</details>

下一站：[坏卡的证据与摘卡的判决](/explain/infra/device-observability/)——设备分进 Pod 跑起来之后，看硬件故障如何经采集、判定与动作闭环摘除。

**延伸阅读。**

- [Kubernetes Dynamic Resource Allocation](https://kubernetes.io/docs/concepts/scheduling-eviction/dynamic-resource-allocation/)：官方文档，介绍 DeviceClass、ResourceClaim、ResourceSlice 与调度流程。
- [KEP-4381: Structured Parameters for DRA](https://github.com/kubernetes/enhancements/tree/master/keps/sig-node/4381-dra-structured-parameters)：设计文档，详述调度器直接读切片匹配与 PreBind 回写时序。
