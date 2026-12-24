---
title: 第 3 站 对象与故障：owner 记账，GCS 单点
description: 小对象内联在 owner 内存，大对象存节点 Plasma 并可溢写磁盘；owner 存活可按血缘重建，owner 挂掉报 OwnerDiedError，GCS 挂则集群失败。
stage: budding
sidebar:
  order: 3
---

:::note[核心结论]
≤100 KB 小对象内联在 `owner` 进程内存，>100 KB 大对象留在产出节点 Plasma 共享内存按需拉取。`owner` 存活时大对象丢失可按血缘重建，`owner` 挂掉报 `OwnerDiedError`，GCS 挂则全集群失败。
:::

<figure class="atlas-figure">
  <img src="/diagrams/ray/object-store-faults.svg" alt="Ray 对象存放位置与故障路径图。左侧正常路径：owner 进程（driver、task 或 actor）保存引用计数与血缘，小于等于 100 KB 的小对象直接内联在 owner 内存；大于 100 KB 的大对象实体存于产出节点的 Plasma 共享内存（写满溢写磁盘），下游 task 按需拉取。右侧三类故障：owner 挂掉导致元数据与血缘灭失、抛出 OwnerDiedError；owner 存活时 Plasma 大对象丢失，由 owner 按 lineage 重建；GCS 挂掉导致整个集群失败。" />
  <figcaption>图 1　左边看小对象与大对象分别存在哪、谁按需来拉；右边看三类故障各自的结局。阅读时先判断出事的是 owner、Plasma 里的对象副本，还是 GCS。</figcaption>
</figure>

## 对象按 100 KB 阈值分流，不可变且按需拉取

Ray 对象不可变，默认按 100 KB 大小决定落点与传输方式：

```text
≤ 100 KB 小对象 ──→ 直接内联（in-process）存于 owner 进程内存（省去跨进程 IPC 开销）
> 100 KB 大对象 ──→ 写入产出节点的 Plasma 共享内存（/dev/shm），写满溢写本地磁盘
跨节点读取      ──→ 不广播，下游 task / actor 真正请求时按需拉取
同节点读取      ──→ NumPy 数组零拷贝且只读，修改内容前须先拷贝一份
```

谁调用 `.remote()` 或 `ray.put()` 产出了 `ObjectRef`，谁就是该对象的 `owner`——它可以是 driver，也可以是任意远程 worker task 或 actor。owner 负责保存引用计数与血缘元数据：所有引用都删掉才释放数据，闭包捕获的引用会被钉住直到 job 结束。

## 故障结局取决于出事的是 Plasma 副本、owner 还是 GCS

排障时先分清失效发生在哪一层，四类机制的边界与代价对照如下：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **Plasma 溢写（Spilling）** | `/dev/shm` 写满时把大对象落到本地磁盘避免崩盘 | 引入磁盘读写 I/O 与吞吐下降 | `Spilled` 累计字节随时间持续走高 |
| **血缘重建（Lineage）** | owner 存活且大对象因节点故障/驱逐丢失时重跑上游 task | 重复计算耗算力；若资源钉死唯一节点则无法换机 | 作业时长被重算拉长，或换机重试卡死 |
| **Ownership 记账** | 去中心化保存引用计数与血缘，避免元数据全压 GCS | owner 自身挂掉则元数据与血缘同时灭失 | 下游 `ray.get()` 抛出 `OwnerDiedError` |
| **GCS 集群状态** | 全局维护集群元数据与节点注册 | 默认纯内存单点，挂掉则整个集群一起失败 | 全集群失联，需外部 Redis 兜底（见[KubeRay 页](/explain/ray/kuberay/)） |

## 用 ray memory --stats-only 盯住 Spilled 趋势判断存储承压

Plasma 共享内存写满后会溢写到本地磁盘，执行只读命令观察水位：

```bash
ray memory --stats-only
```

输出汇总对象存储内存占用，以及 `Spilled` 与 `Restored` 的累计字节与平均读写吞吐（MiB/s）。看 `Spilled` 趋势：持续增长说明长期承压，只涨一小段即停像一次性峰值（方向性信号，非固定阈值）。

:::caution[三个最容易踩的对象与容错误判]
- **以为所有对象都进 Plasma 共享内存** → ≤100 KB 小对象默认内联在 owner 进程内存，频繁传小对象不会走 Plasma。
- **以为只有 driver 拥有的对象才能重建** → 只要 owner（driver、worker task 或 actor）仍存活，大对象丢失都能按血缘重建；只有 owner 挂掉才报 `OwnerDiedError`。
- **以为 task 重试一定能换节点** → 若用自定义资源把 task 钉在唯一节点，该节点挂了就无法换机，应改用 `soft=True` 的 NodeAffinity（资源分配见[运行时与调度页](/explain/ray/runtime-and-scheduling/)）。
:::

**一句话复述。** 小对象内联在 owner 内存，大对象存于产出节点 Plasma 按需拉取；owner 存活时丢失可按血缘重建，owner 挂掉报 `OwnerDiedError`，GCS 挂掉整个集群失败。

**自检：owner 挂了，和 owner 存活但节点故障导致 Plasma 大对象丢失，结局为什么不同？**

<details>
<summary>核对思路</summary>

关键在于元数据与血缘（lineage）保存在 owner 进程里。Plasma 节点丢副本但 owner 仍存活时，owner 能凭血缘重新调度上游 task 重建对象；一旦 owner 自己挂掉，血缘与引用计数同时灭失，系统无从重建，下游 `ray.get()` 只能抛出 `OwnerDiedError`。

</details>

下一站：[第 4 站 四个库：都架在 Core 上，抢同一批资源](/explain/ray/ecosystem/)——摸清 Core 的对象与故障边界后，看 Train、Tune、Serve、Data 为何会争抢同一批资源。

**延伸阅读。**

- [Ray 对象（Objects）](https://docs.ray.io/en/latest/ray-core/objects.html) —— ObjectRef 语义、不可变与引用计数。
- [Ray 对象溢写（Object Spilling）](https://docs.ray.io/en/latest/ray-core/objects/object-spilling.html) —— 写满溢写磁盘与 `ray memory --stats-only` 输出含义。
- [Ray 容错（Fault Tolerance）](https://docs.ray.io/en/latest/ray-core/fault_tolerance/index.html) —— Ownership 模型、`OwnerDiedError` 与 lineage 重建边界。
