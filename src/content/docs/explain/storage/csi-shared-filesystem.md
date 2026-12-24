---
title: 专题：CSI 共享文件系统怎么把访问边界挪到存储网上
description: 访问模式只管跨节点挂载准入，readOnly 才在 VFS 层挡住写入；共享文件系统把边界挪到存储网上，并发写与网络代价也随之落地。
stage: budding
sidebar:
  order: 7
---

:::note[核心结论]
PVC 的访问模式定跨节点挂载准入，Pod 的 `readOnly: true` 才在 VFS 层真正挡住写入；共享文件系统把访问边界挪到存储网上，容器存储接口（CSI）只管交付卷，不管并发写的先后。
:::

## 四档访问模式只管挂载准入，挡住写入靠 readOnly

持久卷请求（PVC）里的 `spec.accessModes` 决定 PV 绑定匹配与调度器的单/多节点挂载准入，但**不会自动给容器挂载点加只读锁**。真要在容器内挡住写入，必须在 Pod 里设 `volumeMounts[].readOnly: true`，Linux VFS 才会加上 `MS_RDONLY`，任何写操作直接返回 `EROFS`。

| 访问模式 | 作用（挂载准入边界） | 代价与限制 | 线上失效信号 |
| --- | --- | --- | --- |
| **ReadWriteOnce（RWO）** | 限单节点挂载读写，同节点多 Pod 仍可共写 | 无法跨节点共享块设备 | 跨节点 Pod 调度卡在挂载冲突（Multi-Attach） |
| **ReadOnlyMany（ROX）** | 允许多节点只读挂载，常用于共享训练集 | 仅控制绑定与准入，不替内核上只读锁 | 未配 `readOnly: true` 时误写未被内核拦截 |
| **ReadWriteMany（RWX）** | 允许多节点同时读写，用于分布式检查点 | 必须走网络，且 CSI 不保证跨节点写顺序 | 多 rank 写同文件触发锁争抢或内容覆盖 |
| **ReadWriteOncePod（RWOP）** | 全集群仅单个 Pod 可读写 | 独占粒度最严，不适合多 Pod 共享 | 第二副本启动时因卷被占用而持续 Pending |

## RWX 必须走网络，CSI 按四步固定顺序把卷交到节点

块设备挂在单台机器上，边界到节点为止；要让多台训练机同时看到同一份数据，卷必须经由共享文件系统走网络。访问模式是申请方声明，卷能力是供给方上限，两者取交集——只有卷具备 `MULTI_NODE` 能力，编排器才会跨节点发布。

CSI 插件分 Controller Plugin（供应与指派节点）与 Node Plugin（节点准备与发布），生命周期顺序固定：

```text
Controller Plugin:  CreateVolume → ControllerPublishVolume
Node Plugin:        NodeStageVolume → NodePublishVolume
```

## 边界挪到存储网后，带宽争抢与元数据锁一起落地

边界上移到网络后，读写全变成网络流量。NFS 每次 RPC 过网且受 `close-to-open` 属性缓存窗口约束；CephFS 构建在 RADOS 之上，客户端直连 OSD 不经网关，但副本复制流量同样压在网络上（未拆分 cluster network 时会挤占 public 网络），同目录高频建文件还会把压力集中到 MDS 目录锁上。

AI 集群里，共享读集常用 ROX 配 `readOnly: true`；分布式检查点用 RWX 时，各 rank 必须写各自独立分片文件（如 `rank_0.pt`..`rank_N.pt`），避开跨节点同文件锁争抢。数据从存储到显存的拷贝路径见[第 2 站 读路径与零拷贝](/explain/storage/read-path/)。

## 先查 PV 的 MODES 列，确认供给能力覆盖 PVC 申请

挂载失败或无法跨节点共享时，先核对集群里每块 PV 实际支持的模式：

```bash
kubectl get pv -o custom-columns=NAME:.metadata.name,MODES:.spec.accessModes,CLASS:.spec.storageClassName
```

输出列出卷名、支持的 `MODES` 列表与 `CLASS`。若某块 PV 的 `MODES` 只含 `ReadWriteOnce`，PVC 里再怎么写 `RWX` 也永远无法兑现。

:::caution[三个最容易踩的共享卷误判]
- **以为 PVC 写了 ROX 就能防止容器误写** → `accessModes` 只管挂载准入，必须配合 Pod 的 `volumeMounts[].readOnly: true` 才会在 VFS 返回 `EROFS`。
- **以为 CSI 支持 RWX 就能并发写同一个文件** → CSI 只管把卷挂到节点，不保证写顺序；分布式存档必须按 rank 写独立分片文件。
- **忽略共享文件系统的底层网络与元数据代价** → NFS 受 `close-to-open` 约束、CephFS 同目录高频建文件压垮 MDS 且复制流占网，切勿当本地盘用。
:::

**一句话复述。** 访问模式定跨节点挂载准入，`readOnly: true` 才在 VFS 层挡住写入；共享文件系统把边界挪到存储网上，分布式写靠分片文件与底层语义兜底。

**自检：多机训练挂载共享数据集，PVC 声明了 ROX，为什么仍要在 Pod 里加 `volumeMounts[].readOnly: true`？**

<details>
<summary>核对思路</summary>

`PVC.spec.accessModes` 只决定 PV 绑定匹配与调度器的多节点挂载准入，不会给容器内的 Linux VFS 挂载点加 `MS_RDONLY`；加上 `readOnly: true` 后，容器内任何误写才会直接被内核以 `EROFS` 拦截。

</details>

返回[AI 存储与数据供给地图](/explain/storage/)，或按问题走[附录三条诊断路线](/explain/storage/appendix/)。

**延伸阅读。**

- [Kubernetes Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) —— RWO、ROX、RWX、RWOP 访问模式与 PV/PVC 绑定语义的官方定义。
- [Kubernetes CSI 文档](https://kubernetes-csi.github.io/docs/) —— Controller Plugin 与 Node Plugin 生命周期调用顺序的规范说明。
