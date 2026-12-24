---
title: 第 3 站 对象与故障：owner 记账，GCS 单点
description: 小对象内联在 owner 内存，大对象存节点 Plasma 并可溢写磁盘；owner 存活可按血缘重建，owner 挂掉报 OwnerDiedError，GCS 挂则集群失败。
stage: seedling
sidebar:
  order: 3
---

**你在哪。** 上一站讲资源怎样分到节点、task 怎样被 `Raylet` 调度上去；这一站接着看 task 的结果放在哪，以及东西丢了怎么办。主线只有一句：小对象内联在 owner 进程内存，大对象留在产出节点的共享内存里按需拉取；owner 存活时大对象丢失可按血缘重建，owner 挂了就找不回；GCS 挂了，整个集群一起失败。

<figure class="atlas-figure">
  <img src="/diagrams/ray/object-store-faults.svg" alt="Ray 对象存放位置与故障路径图。左侧正常路径：owner 进程（driver、task 或 actor）保存引用计数与血缘，小于等于 100 KB 的小对象直接内联在 owner 内存；大于 100 KB 的大对象实体存于产出节点的 Plasma 共享内存（写满溢写磁盘），下游 task 按需拉取。右侧三类故障：owner 挂掉导致元数据与血缘灭失、抛出 OwnerDiedError；owner 存活时 Plasma 大对象丢失，由 owner 按 lineage 重建；GCS 挂掉导致整个集群失败。" />
  <figcaption>图 1　左边看小对象与大对象分别存在哪、谁按需来拉；右边看三类故障各自的结局。阅读时先判断出事的是 owner、Plasma 里的对象副本，还是 GCS。</figcaption>
</figure>

**三件必须记住的事。** 一是对象不可变，且按大小分路径存放。默认 **≤100 KB 的小对象直接内联（in-process）存在 owner 进程内存里**，省去跨进程 IPC 开销；只有 **>100 KB 的大对象**（或被跨节点提升的对象）才写入产出节点的 Plasma 共享内存对象存储（`/dev/shm`）。数据不广播，别的节点上的 task 或 actor 真的请求它时才按需拉取；对象不可变，同节点读取 NumPy 数组即是零拷贝且只读，要改必须先拷贝一份。二是 owner 与引用计数。**谁调用 `.remote()` 或 `ray.put()` 产出了 `ObjectRef`，谁就是该对象的 `owner`**——它可以是 driver，也可以是任意远程 worker task 或 actor。owner 保存对象的引用计数与血缘元数据：所有引用都删掉，数据才释放；闭包捕获的引用会被钉住直到 job 结束。三是三种故障边界。只要 **owner 进程仍然存活**，当节点故障或驱逐导致 Plasma 里的大对象副本丢失时，owner 都能按自己保存的任务血缘（lineage）重新调度上游 task 重建对象；一旦 **owner 自身挂掉**，元数据与血缘随之灭失，下游调 `ray.get()` 会抛出 `OwnerDiedError`；全局控制存储（Global Control Store，GCS）挂了，整个集群失败。

**代价与征兆。** Plasma 共享内存有上限，写满后会把对象溢写（spill）到本地磁盘。要判断溢写是否在持续发生，敲只读命令：

```bash
ray memory --stats-only
```

输出会汇总全局对象存储的内存占用，以及 `Spilled` 与 `Restored` 两项的累计字节数与平均读写吞吐（MiB/s）。判读时看 `Spilled` 字节是否随时间持续增长：一直涨说明对象存储长期承压、不断被挤到磁盘；只涨一小段就停更像一次性峰值。这是方向性信号，而非固定告警阈值。

**容易走错的地方。** 以为所有对象都进共享内存。≤100 KB 的小对象默认内联在 owner 进程内存，频繁传小对象不会走 Plasma。以为只有 driver 拥有的对象才能重建。只要 owner（无论是 driver、worker task 还是 actor）还活着，它拥有的大对象丢失后都能按血缘重建；只有 owner 挂掉才会报 `OwnerDiedError`。以为 task 重试一定能换节点。若 task 用自定义资源钉在唯一节点上，该节点挂了就无法换处重试，应改用 `soft=True` 的 NodeAffinity。资源如何分到节点见[运行时与调度页](/explain/ray/runtime-and-scheduling/)；KubeRay 如何用外部 Redis 保住 GCS 见[KubeRay 页](/explain/ray/kuberay/)。

**一句话检验：** owner 挂了，和 owner 存活但节点故障导致 Plasma 大对象丢失，结局为什么不同？答得出来，说明三种故障边界你已经分清。

**一句话复述：** 小对象内联在 owner 内存，大对象存于产出节点 Plasma 按需拉取；owner 存活时丢失可按血缘重建，owner 挂掉报 `OwnerDiedError`，GCS 挂掉整个集群失败。

**延伸阅读。**

- [Ray 对象（Objects）](https://docs.ray.io/en/latest/ray-core/objects.html) —— ObjectRef 语义、不可变与引用计数。
- [Ray 对象溢写（Object Spilling）](https://docs.ray.io/en/latest/ray-core/objects/object-spilling.html) —— 写满溢写磁盘与 `ray memory --stats-only` 输出含义。
- [Ray 容错（Fault Tolerance）](https://docs.ray.io/en/latest/ray-core/fault_tolerance/index.html) —— Ownership 模型、`OwnerDiedError` 与 lineage 重建边界。
