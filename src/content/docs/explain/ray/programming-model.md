---
title: 第 1 站 编程模型：ObjectRef 与 ActorHandle
description: 调用无状态 task 立即返回 ObjectRef，实例化有状态 actor 返回 ActorHandle，再调其方法才返回 ObjectRef；actor 默认崩溃不重启。
stage: seedling
sidebar:
  order: 1
---

**你在哪。** Ray 是一个 Python 分布式计算框架。全站主线是：调用 → 对象 → 调度 → 故障 → 库 → K8s，这一站位于最前面，只回答一个问题：写下一次远程调用之后，手里拿到的到底是什么。结论先说：调用无状态函数 `f.remote()` 立即返回对象引用（`ObjectRef`）；实例化有状态角色 `ActorClass.remote()` 返回的是角色句柄（`ActorHandle`），再通过句柄调用其方法 `handle.method.remote()` 才返回 `ObjectRef`。task 与 actor 都在 worker 进程里执行，它们之间的先后与数据交接，全靠 `ObjectRef` 串起来。

<figure class="atlas-figure">
  <img src="/diagrams/ray/programming-model.svg" alt="Ray 编程模型图：driver 分出两条远程调用路径。上支调用 f.remote(x) 生成无状态 task，在 worker 进程执行并立即返回 ObjectRef；下支调用 ActorClass.remote() 实例化有状态 actor，在独立 worker 进程保存状态并返回 ActorHandle，再经 handle.method.remote() 返回 ObjectRef，且 actor 默认不重启。右侧注记 ray.get 阻塞取结果，下游 task 可直接把 ObjectRef 当参数。底部虚线框是 placement group，把 task、actor、task 三个方块的资源一次预留。" />
  <figcaption>图 1　看的是一次远程调用分出的两条路：无状态 task 直接返回 ObjectRef，有状态 actor 先返回 ActorHandle 再由方法调用返回 ObjectRef，底部为整组资源的原子预留。</figcaption>
</figure>

图 1 看的是两条调用路径的分叉。无状态 task 与有状态 actor 在返回值、进程生命周期和资源占用上都不相同，下面的正文按这两条路展开。

**三件必须记住的事。** 一是 task 与 `ObjectRef`。给普通 Python 函数加上 `@ray.remote`，它就成了远程函数，每次调用 `f.remote()` 异步生成一个无状态 task，并立即返回 `ObjectRef`。`ObjectRef` 既是结果的未来值（future），也是指向远程对象的唯一标识；只有显式调用 `ray.get()` 才会阻塞等待结果。连续发出十次 `.remote()` 时，十个 task 在 worker 里并行执行；把 `ObjectRef` 直接当参数传给下一个 `.remote()`，下游 task 会等上游完成才启动。二是 actor 与 `ActorHandle`。task 跑完即走、无法保留状态，于是需要 actor：调用 `ActorClass.remote()` 会为该实例新建一个专属 worker 进程保存状态，并返回一个 `ActorHandle`。通过该句柄调用 `handle.method.remote()`，才会异步提交方法调用并返回 `ObjectRef`，同一 actor 的方法共享这份进程内状态。三是 actor 状态观测。在 head 节点（集群主节点 Pod）上执行只读命令：

```bash
kubectl exec -it $HEAD_POD -- ray summary actors
```

输出是按 Actor 类名分组的汇总表，列出每个类处于 `ALIVE`、`PENDING_CREATION`、`DEAD` 等状态的实例计数。判读时，把 `ALIVE` 数目与代码创建的 actor 个数对照；如果 `DEAD` 随时间累积，说明 actor 崩溃后没有被重建。

**代价与征兆。** actor 默认不重启：崩溃后既不重启，也不重试它的 task，要恢复必须显式设置 `max_restarts` 与 `max_task_retries`。task 则相反，默认对系统故障及指定应用异常自动重试。actor 的状态存在进程里，进程没了状态也随之丢失。资源是另一笔代价：actor 调度时默认要 1 个 CPU，运行后不再持有；但资源一旦由你显式声明，就会在整个生命周期里持续占着，调度灵活性低于 task。不需要状态时应优先用 task。

**容易走错的地方。** 其一，把 `ActorClass.remote()` 的返回值当成 `ObjectRef`。它返回的是 `ActorHandle`，用来定位和调用该 actor，本身不能传给 `ray.get()`；调用 `handle.method.remote()` 拿到的才是 `ObjectRef`。其二，用类变量跨实例共享状态。类变量不会在 actor 实例间共享，需要共享的可变状态应放进单独的 actor，把它的 `ActorHandle` 传给各方。其三，一组 task 或 actor 要同时拿到跨节点资源时，应使用放置组（Placement Group）。它以 bundle 为单位原子预留：只要有一个 bundle 放不下，整组保持 pending；删除组会强制杀死仍在使用它的 actor 与 task。

**一句话检验。** 连续写两次 `f.remote(x)`、最后才调用一次 `ray.get()`，两个 task 是否在 `ray.get()` 之前就已经开始并行执行？能说出「是」并区分 `ActorHandle` 与 `ObjectRef`，这一站就读懂了。

**一句话复述。** `f.remote()` 立即返回 `ObjectRef`，`ActorClass.remote()` 返回 `ActorHandle`、再调方法才返回 `ObjectRef`；task 一次性跑完，actor 把状态留在进程里，两者靠 `ObjectRef` 串联。

**延伸阅读。**
- Tasks：https://docs.ray.io/en/latest/ray-core/tasks.html
- Actors：https://docs.ray.io/en/latest/ray-core/actors.html
- Placement Group 调度：https://docs.ray.io/en/latest/ray-core/scheduling/placement-group.html
