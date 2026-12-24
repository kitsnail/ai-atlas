---
title: 存储路径：从块设备到容器里的一个文件，要过三道
description: 容器里的文件要过卷供给、挂载、共享语义三道；每道各定一件事，决定它快不快、谁能同时读。
stage: seedling
sidebar:
  order: 4
---

训练进程打开的 `/data/train.bin`，从底下的块设备走到这个路径，要过三道：卷怎么交到 Pod，内核把哪份文件系统接进目录树，同一份数据允许几个节点以什么方式同时读写。三道各管一件事，也各决定一件事的快慢。记住这三道，比记住某个存储产品的名字有用。

**第一道，卷从哪来。** Pod 不直接碰磁盘，它声明一个持久卷申领（PersistentVolumeClaim，PVC），由它去领取一个持久卷（PersistentVolume，PV）。PVC 与 PV 由控制面一对一绑定，卷的实际供给与发布交给容器存储接口（Container Storage Interface，CSI）插件：Controller 侧负责创建卷、把卷发布到某个节点，Node 侧负责在节点上把卷变成可以挂载的块设备或目录。这一道回答的是卷存在哪、多大、能不能按需创建，以及数据最终落在什么介质或什么网络上。快慢是这个选择的后果，但这一道本身不承诺具体数值，数值要在验收时测。

**第二道，挂载把设备变成路径。** 节点上拿到的卷，要由内核挂载：挂载把设备上的文件系统接到一个目录上，容器才能按路径访问。挂载只解决"路径通向哪里"，并不保证路径底下的读写够快。快慢是第一道所选介质或网络的后果，再叠加第三道的共享方式；挂载本身不改变这两者，具体数值同样要在验收时测。

**第三道，共享语义决定谁能同时用。** 访问模式（access mode）是卷在声明时写下的使用范围。ReadWriteOnce（RWO）只允许一个节点读写，同一节点上的多个 Pod 仍可访问；ReadOnlyMany（ROX）允许多节点只读；ReadWriteMany（RWX）允许多节点读写。RWX 的代价是共享的边界被挪到了网络上：多个节点看到同一份文件系统，一致性与缓存失效由文件系统协议自己处理，延迟里也多了一段网络。访问模式是卷的声明，它不替应用处理并发写入的冲突。

<figure class="atlas-figure">
  <img src="/diagrams/cluster/storage-path.svg" alt="从块设备到容器内路径的四层，以及供给、挂载两道和访问模式各自管哪一段" />
  <figcaption>图 1　三道各管一段：路径从上往下解析，访问模式决定最底层是本地的还是走网络的。</figcaption>
</figure>

**数据集与 checkpoint 为什么不能共用一套规划。** 数据集的读侧把 IO 摊给多个 worker 进程并行加载，关心的是读得多快、能否多个 Pod 同时读。checkpoint 的写侧关心的是存下的东西能否再读回来：分布式检查点每个 checkpoint 产出多个文件（每个进程各写自己的分片），载入时还允许重分片（载入时按新并行度重新切分）。两侧对存储的要求不一样，把它们放进同一个 RWX 卷，读的并发与写的文件布局就会互相牵制，所以规划时应当分卷，各自声明自己需要的访问模式。checkpoint 的存法见[checkpoint](/explain/storage/checkpoint/)，训练侧的读写见[容错与恢复](/explain/training/fault-tolerance/)。

可以用一条只读命令看第三道的声明：

```bash
kubectl get pv -o custom-columns=NAME:.metadata.name,MODES:.spec.accessModes,STATUS:.status.phase
```

读的是每个 PV 声明的访问模式与绑定状态。注意 `MODES` 列输出的是全称（如 `[ReadWriteMany]`、`[ReadWriteOnce]`），分别对应常说的缩写 `RWX`、`RWO`。输出里只有 `[ReadWriteMany]` 的卷才声明了多节点读写；看到 `[ReadWriteOnce]` 就不要假设它能被别的节点并发挂载。

**一句话复述。**卷供给决定卷从哪来，挂载决定路径通向哪里，共享语义决定谁能同时读，三道各定一件事的快慢与并发。

**延伸阅读。**[Kubernetes Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)；[Kubernetes CSI 卷机制](https://kubernetes.io/docs/concepts/storage/volumes/#csi)。
