---
title: 节点标签从哪来：检测与贴标签分两个组件
description: 节点标签由两个组件分工写成：worker 检测硬件并发布 NodeFeature 对象，master 把它写成节点标签；Pod 靠标签选节点。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
节点标签不是手打的，而是节点特性发现（NFD）拆成两段写上去的：nfd-worker 逐节点检测硬件并写 `NodeFeature`，nfd-master 审核后贴成 `Node` 标签，调度器只读最终标签。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/node-feature-discovery.svg" alt="nfd-worker 写 NodeFeature，nfd-master 审核写入 Node 标签，kube-scheduler 读标签选节点" />
  <figcaption>图 1　worker 逐节点上报，master 集中写标签，scheduler 只读节点标签选节点。</figcaption>
</figure>

## NFD 把检测硬件与写节点标签拆成两段接力

调度器只认 `Node` 对象上已有的标签，不会去探测硬件。NFD（Node Feature Discovery）通过三步接力把物理硬件特征变成调度条件：

```text
1. 采集：nfd-worker（DaemonSet）按 CPU / PCI / 内核等特征源探测本机，写入 NodeFeature 对象
2. 贴标：nfd-master（Deployment）监听 NodeFeature，审核命名空间前缀后写入 Node 标签
3. 调度：kube-scheduler 只读 Node 标签，与 Pod 的 nodeSelector 匹配选节点
```

内置特征源生成的标签自带源名，形如 `feature.node.kubernetes.io/cpu-cpuid.AESNI`（示例）；`local` 与 `custom` 来源按特征文件定义命名。

## 拆成 worker 与 master 的核心目的是 RBAC 最小权限隔离

`nfd-worker` 跑在每个工作节点上，只拥有读写本节点 `NodeFeature` 自定义资源的权限，无权直接修改集群 `Node` 对象。

`nfd-master` 以集中式 Deployment 运行，默认优先部署在控制面节点（找不到时落到工作节点），统一审核并写入 `Node` 标签。

这样即便某个工作节点被攻破，攻击者也无法借 worker 权限篡改集群节点标签。master 默认只放行 `feature.node.kubernetes.io/` 前缀的键，超范围的键需由 master 侧配置显式放行。

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **nfd-worker（DaemonSet）** | 按 CPU/PCI/内核等特征源上报 `NodeFeature` | 每节点常驻进程，按周期轮询 | 集群查不到该节点的 `NodeFeature` 对象 |
| **nfd-master（Deployment）** | 审核 `NodeFeature` 并向 `Node` 写入合法标签 | 存在集中控制面依赖与前缀白名单约束 | `NodeFeature` 已更新，但 `Node` 无对应标签 |
| **sleepInterval 周期重检** | 按 `core.sleepInterval`（DaemonSet 默认 60s）刷新特征 | 硬件变更后存在最多一个间隔的同步延迟 | 硬件刚变化一分钟内标签未同步 |
| **kube-scheduler 匹配** | 比对 Pod `nodeSelector` 与节点已有标签 | 不校验硬件实况，键名精确匹配 | Pod 停在 Pending，事件仅报不满足节点选择器 |

## 排查标签缺失先查 NodeFeature，再查 Node 标签

用两条只读命令自下而上定位断点：

```bash
kubectl get nodefeatures -A
kubectl get node <节点名> --show-labels
```

第一条核对 `NodeFeature` 对象是否存在（属于 NFD 的 API 组，对象名按部署而定）。第二条在节点标签中检索以 `feature.node.kubernetes.io/` 开头的键。

两处都有说明检测与贴标链路均已打通；若第一条为空则查 worker DaemonSet，若第一条有而第二条缺则查 master 状态与标签前缀白名单。

:::caution[三个最容易踩的 NFD 排障误判]
- **Pod 报节点不满足选择器就断定硬件缺失** → 调度器只比对字符串，最常见原因其实是 `nodeSelector` 里的标签键名拼错。
- **硬件刚插拔完 30 秒标签没变就以为 NFD 挂了** → DaemonSet 默认 `core.sleepInterval` 为 60 秒，一分钟内不同步属于正常延迟。
- **自定义特征写了非默认前缀却怪 worker 没采集** → worker 会上报进 `NodeFeature`，但超出 `feature.node.kubernetes.io/` 的键会被 master 默认拦截。
:::

**一句话复述。** worker 发布 NodeFeature，master 审核并写节点标签，调度器按标签选节点；症状出现在哪一段，断点就在哪一段。

**自检：某节点上 `kubectl get nodefeatures -A` 能看到包含自定义标签的对象，但 `kubectl get node --show-labels` 里没有这个键，最可能卡在哪两个环节？**

<details>
<summary>核对思路</summary>

worker 侧上报正常，断点在第二段（nfd-master）：先检查 `nfd-master` Deployment 是否正常运行，再确认该自定义标签是否超出默认的 `feature.node.kubernetes.io/` 前缀且未在 master 配置中放行。

</details>

下一站：[容器设备接口（CDI）是什么](/explain/infra/container-device-interface/)——节点选定之后，看容器运行时如何按设备名把硬件挂进容器。

**延伸阅读。**

- [Node Feature Discovery Architecture](https://kubernetes-sigs.github.io/node-feature-discovery/stable/deployment/architecture.html)：官方架构文档，说明 nfd-worker 与 nfd-master 的职责拆分与安全边界。
- [Kubernetes Assigning Pods to Nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/)：官方文档，说明 `nodeSelector` 与节点亲和性如何消费节点标签。
