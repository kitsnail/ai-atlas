---
title: 存储路径：从块设备到容器里的一个文件，要过三道
description: 容器里的文件要过卷供给、挂载、共享语义三道；每道各定一件事，决定它快不快、谁能同时读。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
容器里的 `/data/train.bin` 从块设备走到进程，要过**卷供给、挂载、共享语义**三道。供给定介质，挂载通路径，共享语义定并发边界；记住三道比记住存储产品名更有用。
:::

<figure class="atlas-figure">
  <img src="/diagrams/cluster/storage-path.svg" alt="从块设备到容器内路径的四层，以及供给、挂载两道和访问模式各自管哪一段" />
  <figcaption>图 1　三道各管一段：路径从上往下解析，访问模式决定最底层是本地的还是走网络的。</figcaption>
</figure>

## 从块设备到容器文件要过卷供给、挂载、共享语义三道

把存储路径按职责拆成三段，每段只管一件事：

```text
块设备 / 远端卷 ──(1. 卷供给：PVC/PV + CSI Controller/Node)──▶ 节点设备或目录
                 ──(2. 挂载：内核接入目录树)──────────────────▶ 容器内 /data/train.bin
                 ──(3. 共享语义：RWO / ROX / RWX)─────────────▶ 决定谁能同时读写
```

第一道是卷供给。Pod 不直接碰磁盘，它声明持久卷申领（PersistentVolumeClaim，PVC），由控制面与持久卷（PersistentVolume，PV）一对一绑定。

实际供给交给容器存储接口（Container Storage Interface，CSI）插件：Controller 侧建卷并发布到节点，Node 侧在节点上把它落成可挂载的块设备或目录。

第二道是内核挂载。它把设备上的文件系统接到目录树，容器才能按路径访问；但它只解决「路径通向哪里」，不改变底层介质或共享方式，快慢必须在验收时实测。

## 三种访问模式把共享边界、协议开销与并发风险绑在一起

第三道共享语义由卷声明的访问模式（access mode）写死。访问模式只划定节点级使用范围，**不替应用处理并发写入的冲突**：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **ReadWriteOnce（RWO）** | 单节点读写，同节点多 Pod 仍可共享 | 跨节点无法并发挂载 | 跨机 Pod 挂载卡在卷附着冲突 |
| **ReadOnlyMany（ROX）** | 多节点只读共享同一份数据集 | 无法在线写入或原地更新 | 写路径直接报只读文件系统错误 |
| **ReadWriteMany（RWX）** | 多节点并发读写，共享边界移到网络 | 多一段网络延迟，协议背一致性与缓存失效 | 多机写吞吐骤降、元数据延迟抖动 |

## 现场查 PV 访问模式，不要凭挂载成功反推跨机可读

上线或排障时，用一条只读命令核对第三道的声明：

```bash
kubectl get pv -o custom-columns=NAME:.metadata.name,MODES:.spec.accessModes,STATUS:.status.phase
```

输出读的是每个 PV 的访问模式与绑定状态。`MODES` 列打印全称（如 `[ReadWriteMany]`、`[ReadWriteOnce]`），分别对应 `RWX`、`RWO`。

只有看到 `[ReadWriteMany]` 才说明卷声明了多节点读写；看到 `[ReadWriteOnce]` 就不要假设别的节点也能并发挂载。

## 数据集读并发与 checkpoint 写分片诉求相反，必须分卷规划

数据集读侧把 IO 摊给多个 worker 进程并行加载，关心读得多快、能否多 Pod 同时读。

checkpoint 写侧关心存下的状态能否读回：分布式检查点每次产出多个文件（各进程写自己的分片），载入时还允许按新并行度重分片。

两侧诉求相反，放进同一个 RWX 卷会让读并发与写文件布局互相牵制，规划时应分卷并各自声明访问模式。存法见[checkpoint](/explain/storage/checkpoint/)，训练侧读写见[容错与恢复](/explain/training/fault-tolerance/)。

:::caution[三个最容易踩的存储误判]
- **挂载成功就等于读写够快** → 挂载只打通目录树；速度由第一道介质与第三道网络共享决定，具体数值必须验收实测。
- **声明了 RWX 就能随便多机写同一文件** → RWX 把共享边界挪到网络，延迟多一跳且协议只保文件系统语义，不替应用解并发写冲突。
- **数据集和 checkpoint 共用一个 RWX 卷省事** → 读并发与多分片写布局互相牵制，规划时必须分卷、分别声明访问模式。
:::

**一句话复述。** 卷供给决定卷从哪来，挂载决定路径通向哪里，共享语义决定谁能同时读，三道各定一件事的快慢与并发。

**自检：某卷的 `MODES` 输出为 `[ReadWriteOnce]`，同一节点上的两个 Pod 能否同时挂载它？跨节点的两个 Pod 呢？**

<details>
<summary>核对思路</summary>

同节点的两个 Pod 可以同时访问 `ReadWriteOnce`（RWO）卷；跨节点的两个 Pod 不能并发挂载，多节点读写必须使用声明为 `ReadWriteMany`（RWX）的卷。

</details>

下一站：[可靠性闭环：坏卡和掉线的节点](/explain/cluster/reliability-loop/)——数据能稳稳读写之后，看卡坏了或节点掉线时发现、摘除、恢复各归谁管。

**延伸阅读。**

- [Kubernetes Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) —— PV/PVC 绑定生命周期与访问模式定义。
- [Kubernetes CSI 卷机制](https://kubernetes.io/docs/concepts/storage/volumes/#csi) —— Controller 侧与 Node 侧供给职责边界。
