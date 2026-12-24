---
title: SR-IOV operator 的控制面：三个 CR 谁写谁读
description: 节点侧 Policy 写期望、config daemon 改节点、NodeState 报结果；网络侧 SriovNetwork 写意图，operator 生成 NAD。
stage: seedling
sidebar:
  order: 14
---

照着 runbook 敲，会接连碰到三个 CR：`SriovNetworkNodePolicy`、`SriovNetworkNodeState`、`SriovNetwork`，最后还多出一个 NAD。它们不是三套并列的功能，而是两组"期望—观测"：节点侧你写 Policy，operator 把它变成每台节点的一份 NodeState；网络侧你写 SriovNetwork，operator 把它变成网络附加定义。中间的搬运工是 operator 和跑在每台节点上的 config daemon。看懂谁写谁读，出事才知道该看哪一个。

先看节点侧为什么是两个 CR。Policy 是用户写的期望：要几块虚拟功能（Virtual Function，VF）、选哪块网卡、绑哪种驱动。operator 的 policy controller 按 `nodeSelector` 为每个命中的节点创建一份 NodeState，名字直接取节点名，spec 由该节点命中的 policy 渲染进去；真正把配置落到主机的是每台节点上的 config daemon，它执行完再把结果写回 NodeState 的 status。所以 NodeState 不是用户创建的，它记录"这台节点被要求成什么样、实际做成了什么样"，节点名就是它的名字。

`nodeSelector` 决定影响面：policy 只命中 label 里包含全部 key=value 的节点，selector 为空则命中所有节点——这也是 apply 前要先列出会被命中节点的原因。多个 policy 命中同一台节点的同一网卡时，按 `priority`（取值 `0–99`，数值越小优先级越高，`99` 最低）合并；同 `priority` 时按 Policy 的 `metadata.name` 字典序排列，不重叠的 VF 范围叠加，重叠部分以高优先级为准。

config daemon 是实际的执行者。它读 NodeState 的 spec，改节点上的 VF 配置，必要时排水（把节点上的 Pod 迁走）或重启，然后把 `syncStatus` 和 `lastSyncError` 写回。所以"operator 装好了但 VF 没出来"，要看的不是 operator Pod，而是这台节点上 daemon 的日志。

网络侧分工同样清楚。`SriovNetwork` 是意图：用哪个资源名、VLAN 多少、IPAM 怎么配。operator 把它渲染成网络附加定义（NetworkAttachmentDefinition，NAD），`spec.config` 就是那份 CNI 配置。这里有个常见误解：SriovNetwork 并不是"必须"放在 operator 命名空间——`networkNamespace` 为空时，NAD 就生成在 SriovNetwork 自己所在的命名空间；只有 `networkNamespace` 指向别的命名空间时，CR 才必须待在 operator 命名空间，否则会被拒绝、不生成 NAD。

`syncStatus` 三个值对应调谐的三个位置。`InProgress` 表示这一轮正在应用，开始调谐时先写它，上一轮的错误不会立刻清掉；`Succeeded` 表示配置已成功应用；`Failed` 表示这一轮失败，原因在 `lastSyncError` 里。长时间停在 `InProgress`，多半是在等排水或反复重试；达到每代允许的重启次数上限时会直接转 `Failed`。一条只读命令看全：

```bash
kubectl get sriovnetworknodestate <节点名> -n sriov-network-operator -o yaml
```

| 对象 | 谁写 | 谁读 | 它是什么 |
| --- | --- | --- | --- |
| SriovNetworkNodePolicy | 用户 | operator | 节点期望态 |
| SriovNetworkNodeState | operator 写 spec，config daemon 写 status | 用户、operator | 节点观测态 |
| SriovNetwork | 用户 | operator | 网络意图 |
| NetworkAttachmentDefinition | operator | Multus 与 CNI 插件 | 渲染产物 |

一句话复述：Policy 写期望，daemon 改节点，NodeState 报结果；SriovNetwork 写意图，operator 出 NAD。唯一的硬约束是名字：policy 的 `resourceName`、SriovNetwork 的 `resourceName`、Pod 请求里的资源名必须对得上，对不上时整条链路从节点配置到调度都会断。

**延伸阅读。** [SR-IOV Network Operator](https://github.com/k8snetworkplumbingwg/sriov-network-operator) · [SR-IOV Network Operator API Reference](https://github.com/k8snetworkplumbingwg/sriov-network-operator/blob/master/doc/api.md)
