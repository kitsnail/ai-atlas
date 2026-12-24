---
title: 专题：CSI 共享文件系统怎么把访问边界挪到存储网上
description: 访问模式在申请时划出卷能被几个节点同时挂载的边界；共享文件系统把这条边界挪到网络上，代价也跟着挪过去。
stage: seedling
sidebar:
  order: 7
---

**你在哪。** 本专题接在 AI 存储六站之后，回答多节点训练集群里的挂载边界：为什么多机共享数据集与分布式存档必须走共享文件系统。访问模式划出边界，共享文件系统把边界从单台机器挪到存储网上，代价也随之落到网络上；容器存储接口（Container Storage Interface，CSI）只负责把卷交到节点，不决定写的先后。

**四档访问模式与只读边界。** 持久卷请求（PVC）里的 `spec.accessModes` 规定卷能被几个节点挂载：单节点读写（ReadWriteOnce，RWO）限单节点挂载，但同节点多 Pod 仍可同时读写；多节点只读（ReadOnlyMany，ROX）允许多节点只读挂载，常用于共享训练数据集；多节点读写（ReadWriteMany，RWX）允许多节点同时读写，用于分布式检查点落盘；单 Pod 读写（ReadWriteOncePod，RWOP）保证全集群仅一个 Pod 可读写。注意把两件事分开：`PVC.spec.accessModes` 只管 PV 绑定匹配与调度器的单/多节点挂载准入，本身不自动给容器挂载点加只读锁；真要在容器内挡住写入，必须在 Pod 里设 `volumeMounts[].readOnly: true`，内核会在 Linux VFS 挂载点加上 `MS_RDONLY`，任何写操作都会被直接以 `EROFS` 拒绝。

**为什么 RWX 必须走网络。** 块设备挂在一台机器上，边界到节点为止；要让多台训练机同时看到同一份数据，卷就得走网络。NFS 把共享目录挂进 Pod，多个写者可同时挂载；CephFS 构建在 RADOS 之上，客户端直接与存储节点通信，不经网关中转。CSI 插件分两类：Controller Plugin 负责供应与指派节点，Node Plugin 跑在目标节点上完成本机准备与发布，顺序固定为 `CreateVolume`、`ControllerPublishVolume`、`NodeStageVolume`、`NodePublishVolume`。只有卷具备 `MULTI_NODE` 能力，编排器才会跨节点发布；访问模式是申请方声明，卷能力是供给方上限，两者取交集。

**存储网络代价与并发写边界。** 边界挪到网络后，读写全变成网络流量：NFS 每次 RPC 过网，Ceph 客户端直连 OSD 且复制流量同样压在网络上（未分 cluster network 时会挤占 public 网络）。更关键的是多节点并发写：CSI 与访问模式都不保证写入顺序。AI 集群里读集常用 ROX（配 `readOnly: true`），分布式 Checkpoint 用 RWX 时，各 rank 必须写各自独立分片文件（如 `rank_0.pt`..`rank_N.pt`）以避开跨节点同文件锁争抢；同时要看清底层语义——NFS 受 `close-to-open` 属性缓存窗口约束，而 CephFS 在同目录高频建文件时会把压力集中到 MDS 目录锁上。

出问题时先核对集群里每块 PV 支持的模式，看 `MODES` 列是否覆盖 PVC 的申请：

```bash
kubectl get pv -o custom-columns=NAME:.metadata.name,MODES:.spec.accessModes,CLASS:.spec.storageClassName
```

若某块 PV 只列出 `ReadWriteOnce`，申请写 `RWX` 永远无法兑现。数据从存储到显存的拷贝路径见[第 2 站 读路径与零拷贝](/explain/storage/read-path/)。

**一句话复述。** 访问模式定跨节点挂载准入，`readOnly: true` 才在 VFS 层挡住写入；共享文件系统把边界挪到存储网上，分布式写靠分片文件与底层文件系统语义兜底。

**延伸阅读。**

- [Kubernetes Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) —— RWO、ROX、RWX、RWOP 访问模式与 PV/PVC 绑定语义的官方定义。
- [Kubernetes CSI 文档](https://kubernetes-csi.github.io/docs/) —— Controller Plugin 与 Node Plugin 生命周期调用顺序的规范说明。
