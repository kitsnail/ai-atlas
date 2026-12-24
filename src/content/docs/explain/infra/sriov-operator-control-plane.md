---
title: SR-IOV operator 的控制面：三个 CR 谁写谁读
description: 节点侧 Policy 写期望、config daemon 改节点、NodeState 报结果；网络侧 SriovNetwork 写意图，operator 生成 NAD。
stage: budding
sidebar:
  order: 14
---

:::note[核心结论]
SR-IOV operator 的三个 CR 不是并列功能，而是两组「期望—观测」链路：**节点侧 Policy 写期望、config daemon 改主机、NodeState 报结果；网络侧 SriovNetwork 写意图、operator 渲染 NAD**。
:::

## 节点侧拆成 Policy 与 NodeState，把用户期望与节点执行解耦

控制面分节点侧与网络侧两条独立链路，中间由 operator 与每台节点上的 config daemon 衔接：

```text
节点侧：SriovNetworkNodePolicy（用户写期望）
     → operator policy controller 按 nodeSelector 渲染每台节点的 SriovNetworkNodeState.spec
     → 节点 config daemon 改主机 VF（必要时排水/重启）并写回 NodeState.status

网络侧：SriovNetwork（用户写网络意图）
     → operator 渲染 NetworkAttachmentDefinition（spec.config 为 CNI 配置）
     → Multus 与 CNI 插件读取 NAD 为 Pod 挂网卡
```

`SriovNetworkNodeState` 不是用户手工创建的，名字直接取节点名，记录「这台节点被要求成什么样、实际做成了什么样」。

`nodeSelector` 决定变更影响面：只命中 label 包含全部 `key=value` 的节点，**selector 为空则命中集群所有节点**，因此 apply 前必须先核对命中清单。

多条 Policy 命中同一台节点的同一网卡时，按 `priority`（`0–99`，数值越小优先级越高，`99` 最低）合并；同 `priority` 按 `metadata.name` 字典序排列，不重叠的 VF 范围叠加，重叠部分以高优先级为准。

## 网络侧由 SriovNetwork 渲染 NAD，命名空间归属有硬门槛

`SriovNetwork` 描述网络意图：使用哪个资源名、VLAN 多少、IPAM 怎么配。operator 据此渲染出网络附加定义（NetworkAttachmentDefinition，NAD），其 `spec.config` 就是最终的 CNI 配置。

`SriovNetwork` 的命名空间归属有一条硬规则：`networkNamespace` 为空时，NAD 生成在 `SriovNetwork` 自己所在的命名空间；只有 `networkNamespace` 指向其他命名空间时，该 CR 才必须创建在 operator 命名空间，否则会被拒绝、不生成 NAD。

整条控制面还有一道贯穿全链的硬约束：`SriovNetworkNodePolicy` 的 `resourceName`、`SriovNetwork` 的 `resourceName`、以及 Pod 请求的资源名三处必须严格一致，缺一处就会从节点配置到调度整段断开。

## 查 NodeState 的 syncStatus 与 daemon 日志，才能定位执行卡点

真正动主机网卡的是每台节点上的 config daemon：它读 NodeState 的 spec 改 VF 配置，必要时排水或重启，再把 `syncStatus` 与 `lastSyncError` 写回 status。

`syncStatus` 三个值标出调谐位置：`InProgress` 表示本轮正在应用（开始时先写它，上轮错误不会立刻清空，长时间停留多半在等排水或反复重试）；`Succeeded` 表示已落地；`Failed` 表示失败（达每代重启次数上限也会直接转 `Failed`），具体原因看 `lastSyncError`。

用一条只读命令看全单节点的期望、观测状态与最近错误：

```bash
kubectl get sriovnetworknodestate <节点名> -n sriov-network-operator -o yaml
```

核对四个控制面对象的读写边界与失效信号：

| 对象 | 谁写谁读与作用 | 约束与代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **SriovNetworkNodePolicy** | 用户写、operator 读；声明节点 VF 期望 | `nodeSelector` 为空命中全集群；多条按 `priority` 合并 | 误命中生产节点或重叠范围被高优覆盖 |
| **SriovNetworkNodeState** | operator 写 spec、daemon 写 status；单节点观测态 | 与节点同名，用户勿手工创建或直改 | `syncStatus` 久停 `InProgress` 或转 `Failed` |
| **SriovNetwork** | 用户写、operator 读；声明 VLAN/IPAM 网络意图 | 跨命名空间生成 NAD 时须放 operator 命名空间 | 放错命名空间被拒，迟迟无 NAD |
| **NetworkAttachmentDefinition** | operator 写、Multus/CNI 读；渲染出的 CNI 配置 | 强依赖三处 `resourceName` 严格一致 | Pod 调度 Pending 或挂载不到 VF |

:::caution[三个最容易踩的控制面误判]
- **operator 装好了但 VF 没出来，只盯着 operator Pod 日志看** → 实际改节点的是每台主机上的 config daemon，应先看 NodeState 的 `syncStatus`/`lastSyncError` 与该节点 daemon 日志。
- **以为 `SriovNetwork` 必须放在 operator 命名空间** → `networkNamespace` 留空时放业务命名空间即可就地生成 NAD；只有跨命名空间指向别处时才必须放 operator 命名空间。
- **以为 `syncStatus` 变成 `InProgress` 时 `lastSyncError` 已被清空** → daemon 开始新一轮调谐时不会立刻清除上一轮的 `lastSyncError`，排障须结合时间戳与事件核对。
:::

**一句话复述。** Policy 写期望，daemon 改节点，NodeState 报结果；SriovNetwork 写意图，operator 出 NAD；三处 `resourceName` 必须严格对齐。

**自检：你在业务命名空间 `app-ns` 里建了一个 `SriovNetwork`，并设置了 `networkNamespace: target-ns`（指向另一个命名空间），但一直看不到对应的 NAD，踩了哪条规则？**

<details>
<summary>核对思路</summary>

只有 `networkNamespace` 留空时，NAD 才会生成在 `SriovNetwork` 自己所在的命名空间；一旦 `networkNamespace` 指向别的命名空间，该 CR 必须创建在 operator 命名空间，否则会被拒绝、不生成 NAD。

</details>

下一站：[配置 VF 为什么要排水，甚至重启节点](/explain/infra/why-sriov-config-drains-nodes/)——看 config daemon 改动节点时为何触发节点级排水与整机重启。

**延伸阅读。**

- [SR-IOV Network Operator](https://github.com/k8snetworkplumbingwg/sriov-network-operator) —— 官方仓库，含架构与控制面调谐说明。
- [SR-IOV Network Operator API Reference](https://github.com/k8snetworkplumbingwg/sriov-network-operator/blob/master/doc/api.md) —— `SriovNetworkNodePolicy`、`SriovNetworkNodeState` 与 `SriovNetwork` 完整字段参考。
