---
title: 第 3 站 对象与故障：owner 记账，GCS 单点
description: 结果留在节点共享内存里按需拉取，owner 记着引用，owner 挂了对象找不回；GCS 挂了整个集群一起失败。
stage: seedling
sidebar:
  order: 3
---

**你在哪。** 上一站讲资源怎样分到节点、task 怎样被调度上去；这一站接着看 task 的结果放在哪，以及东西丢了怎么办。主线只有一句：结果留在节点共享内存里，远端按需拉取；owner 记着引用，owner 挂了对象就找不回；GCS 挂了，整个集群一起失败。

<figure class="atlas-figure">
  <img src="/diagrams/ray/object-store-faults.svg" alt="Ray 对象存放位置与故障路径图。左侧正常路径：task 或 actor（owner）与共享内存中的对象存储相连，需要该对象的 task 按需拉取，并标注引用计数。右侧三类故障：owner 挂掉得到 OwnerDiedError，不能自动恢复；driver 拥有的对象丢失，按 lineage 重建；GCS 挂掉，整个集群失败。" />
  <figcaption>图 1　左边看对象存在哪、谁按需来拉；右边看三类故障各自的结局。阅读时先判断出事的是 owner、driver 拥有的对象，还是 GCS。</figcaption>
</figure>

**三件必须记住的事。** 一是对象不可变，存放在节点共享内存里，按需拉取。每个节点有一个对象存储（object store），底层是共享内存，task 的结果就写在这里。数据不广播，只有别的节点上的 task 或 actor 真的请求它，才会被拉过去。对象一旦创建就不能改，所以同一个对象的副本无需同步，读的一方也可以直接看这块内存；NumPy 数组读取时即是零拷贝，返回的数组只读，要改得先自己拷一份。想改值，只能新建一个对象。二是 owner 与引用计数。owner 是创建这个对象的 task 或 actor，也就是调用 `ray.put()` 或 `foo.remote()` 的一方。引用计数由它管：所有引用都删掉，数据才释放；闭包捕获的引用会被钉住，直到 job 结束。三是三种故障边界。owner 挂了，调用方手里残留的 ObjectRef 调 `ray.get` 会抛出 `OwnerDiedError`，Ray 无法自动恢复这个对象；driver 拥有的对象丢失，Ray 可以按血缘（lineage，即记下生成对象的 task）自动重建；全局控制存储（Global Control Store，GCS）挂了，整个集群失败。

**代价与征兆。** 对象存储有上限，满了就把对象溢写（spill）到本地磁盘。要判断这件事是否在持续发生，敲只读命令：

```bash
ray memory --stats-only
```

输出形如列出 spilled 与 restored 两组的字节数与读写吞吐；真实输出本文未附。判读时看 spilled 字节是否随时间持续增长。它一直涨，说明存储长期处在满的压力下，对象不断被挤到盘上；只涨一小段就停，更像一次性的峰值。官方页没有给出阈值，这是方向上的信号，不是告警线。

**容易走错的地方。** 以为 ObjectRef 是值。`.remote()` 立刻返回的 ObjectRef 只是一个指针，结果还留在产生它的地方，不调 `ray.get`，数据就不会被拉过来。以为所有丢失的对象都能重建。只有 driver 拥有的对象能按血缘重建；owner 挂了的对象只会报错。以为 task 重试一定能换节点。如果 task 用自定义资源钉在唯一一个节点上，那个节点挂了就换不到别处重试，要改用 `soft=True` 的 NodeAffinity（soft 表示只是偏好，节点不可用时允许换节点）。资源怎样分到节点，见[运行时与调度页](/explain/ray/runtime-and-scheduling/)；在 KubeRay 上如何用外部 Redis 保住 GCS，见[KubeRay 页](/explain/ray/kuberay/)。

**一句话检验：** owner 挂了，和 driver 拥有的对象丢失，结局为什么不同？答得出来，说明三种故障边界你已经分清。

**一句话复述：** 结果留在节点共享内存里，远端按需拉取；owner 记着引用，owner 挂了对象找不回，driver 拥有的可按血缘重建，GCS 挂了整个集群一起失败。

**延伸阅读。**

- [Ray 对象（Objects）](https://docs.ray.io/en/latest/ray-core/objects.html) —— ObjectRef 的指针语义、不可变与引用计数，读第一节和引用计数部分。
- [Ray 对象溢写（Object Spilling）](https://docs.ray.io/en/latest/ray-core/objects/object-spilling.html) —— 存储满时如何溢写到磁盘，以及 `ray memory --stats-only` 的输出含义。
- [Ray 容错（Fault Tolerance）](https://docs.ray.io/en/latest/ray-core/fault_tolerance/index.html) —— OwnerDiedError、lineage 重建与 task 重试的官方边界。

来源说明：以上内容依据 Ray 官方文档的 objects、objects/serialization、object-spilling、tasks、actors、fault_tolerance 各页，以及 GCS 容错页，页面均未标注 Ray 版本。
