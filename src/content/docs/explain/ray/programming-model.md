---
title: 第 1 站 编程模型：调用先返回 ObjectRef
description: 一次 @ray.remote 调用立即返回 ObjectRef；task 无状态、跑完即走，actor 把状态留在进程里，默认崩溃后不重启。
stage: seedling
sidebar:
  order: 1
---

**你在哪。** Ray 是一个 Python 分布式计算框架。全站主线是：调用 → 对象 → 调度 → 故障 → 库 → K8s，这一站位于最前面，只回答一个问题：写下一次远程调用之后，手里拿到的到底是什么。结论先说：拿到的是一个对象引用（ObjectRef），结果可能还没算出来；task 与 actor 都在 worker 进程里执行，它们之间的先后与数据交接，全靠这个引用串起来。

<figure class="atlas-figure">
  <img src="/diagrams/ray/programming-model.svg" alt="Ray 编程模型图：driver 调用 f.remote(x) 后立即得到 ObjectRef，从它分出两支。上支是无状态的 task，经 worker 进程产生结果对象；下支是有状态的 actor，状态留在 worker 进程里，默认不重启。右侧注记 ray.get 阻塞取结果，下游 task 可直接把 ObjectRef 当参数。底部虚线框是 placement group，把 task、actor、task 三个方块的资源一次预留。" />
  <figcaption>图 1　看的是一次远程调用之后分成的两条路：谁立即返回，谁在 worker 里保存状态，资源又在哪里被整组预留。</figcaption>
</figure>

图 1 看的是调用之后的去向。先看上方的 ObjectRef：它立即返回，之后才分出 task 与 actor 两条路，下面的正文按这两条路展开。

**三件必须记住的事。** 一是 task。给普通 Python 函数加上 `@ray.remote`，它就成了远程函数，每次异步调用生成一个 task。task 无状态，只接收输入、产出结果，跑在哪个进程里都不改变结果。二是 ObjectRef 与 `ray.get`。`.remote()` 立即返回 ObjectRef，它既是结果的未来值（future），也是指向远程对象的唯一标识；只有显式调用 `ray.get` 才会阻塞，直到任务完成。所以连续发出十次 `.remote()`，调用方不等，十个 task 在 worker 里并行执行，真正的等待发生在 `ray.get` 那一行。下游也不必先取值：把 ObjectRef 直接当参数传给下一个 `.remote()`，依赖另一 task 输出的 task 在上游完成前不会启动。三是 actor 与代价。task 每次调用都是一次性的，状态无处可留，于是需要 actor：Ray 为每个 actor 实例新建一个 worker 进程，同一 actor 的方法共享这份状态。

只读命令可以看 actor 的实际分布，在 head 节点（集群的主节点 Pod）上执行：

```bash
kubectl exec -it $HEAD_POD -- ray summary actors
```

输出的形态是按 actor 类名分组，每组列出各状态的计数，本文未附真实样例。判读时，把 ALIVE 的数目与代码里创建的 actor 个数对一下；如果 DEAD 的数目随时间累积，可能说明 actor 崩溃后没有被重建，因为默认不重启。

**代价与征兆。** actor 默认不重启：崩溃后既不重启，也不重试它的 task，要恢复必须显式设置 `max_restarts` 与 `max_task_retries`。task 则相反，默认对系统故障及指定的应用异常自动重试。actor 的状态存在进程里，进程没了，状态也跟着没了，这是 task 不会遇到的代价。资源是另一笔代价：actor 调度时默认要 1 个 CPU，运行后不再持有；但资源一旦由你显式声明，就会整个生命周期占着，调度灵活性因此低于 task。官方建议不需要状态时用 task。

**容易走错的地方。** 其一，以为 `.remote()` 已经算完。它返回的只是 ObjectRef，结果要等 `ray.get`，不取值就拿不到数据。其二，用类变量跨实例共享状态。类变量不会在实例之间共享，需要共享的可变状态应放进另一个 actor，把它的句柄（handle）传过去。其三，一组 task 或 actor 要同时拿到跨节点的资源，应使用放置组（Placement Group）。它以 bundle 为单位原子预留：只要有一个 bundle 放不下，整组都不预留，保持 pending；删除组则会强制杀死仍在使用它的 actor 与 task。

**一句话检验。** 连续写两次 `f.remote(x)`、最后才调用一次 `ray.get`，两个 task 是否在 `ray.get` 之前就已经开始并行执行？能说出「是」并解释为什么，这一站就读懂了。

**一句话复述。** `.remote()` 先返回一个 ObjectRef，task 在 worker 里一次性跑完，actor 把状态留在进程里，两者都靠 ObjectRef 相连；对象存放、调度与故障，留给后面几站。

**延伸阅读。**
- Tasks：https://docs.ray.io/en/latest/ray-core/tasks.html
- Actors：https://docs.ray.io/en/latest/ray-core/actors.html
- Placement Group 调度：https://docs.ray.io/en/latest/ray-core/scheduling/placement-group.html

来源说明：本页依据上述 Ray 官方文档页（ray-core 的 tasks、actors、placement group 页）的摘录与核对；`ray summary actors` 的输出形态为推断，未取得真实样例。官方文档在本页涉及的版本号上未作标注，本页不写具体版本。
