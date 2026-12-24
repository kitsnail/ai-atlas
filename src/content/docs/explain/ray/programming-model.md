---
title: 第 1 站 编程模型：ObjectRef 与 ActorHandle
description: 调用无状态 task 立即返回 ObjectRef，实例化有状态 actor 返回 ActorHandle，再调其方法才返回 ObjectRef；actor 默认崩溃不重启。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
调用无状态函数 `f.remote()` 立即返回 `ObjectRef`；实例化有状态角色 `ActorClass.remote()` 返回 `ActorHandle`，再调其方法才返回 `ObjectRef`。两者都在 worker 进程执行，全靠 `ObjectRef` 串联数据与先后依赖。
:::

<figure class="atlas-figure">
  <img src="/diagrams/ray/programming-model.svg" alt="Ray 编程模型图：driver 分出两条远程调用路径。上支调用 f.remote(x) 生成无状态 task，在 worker 进程执行并立即返回 ObjectRef；下支调用 ActorClass.remote() 实例化有状态 actor，在独立 worker 进程保存状态并返回 ActorHandle，再经 handle.method.remote() 返回 ObjectRef，且 actor 默认不重启。右侧注记 ray.get 阻塞取结果，下游 task 可直接把 ObjectRef 当参数。底部虚线框是 placement group，把 task、actor、task 三个方块的资源一次预留。" />
  <figcaption>图 1　看的是一次远程调用分出的两条路：无状态 task 直接返回 ObjectRef，有状态 actor 先返回 ActorHandle 再由方法调用返回 ObjectRef，底部为整组资源的原子预留。</figcaption>
</figure>

## 无状态 task 直接交出 ObjectRef，有状态 actor 先给句柄再调方法

Ray 远程调用按「是否保留进程内状态」分出两条路径：

```text
无状态 task ：f.remote(x) ──→ 立即返回 ObjectRef ──→ 下游 .remote(ref) 自动等上游 / ray.get(ref) 阻塞取回
有状态 actor：ActorClass.remote() ──→ 建专属 worker 并返回 ActorHandle ──→ handle.method.remote() 返回 ObjectRef
```

给普通 Python 函数加上 `@ray.remote` 后，每次调用 `f.remote()` 异步生成无状态 task 并立即返回 `ObjectRef`（结果的未来值与唯一标识）。连续发出十次 `.remote()` 会并行派发到 worker；把 `ObjectRef` 直接传给下游 `.remote()`，下游会自动等上游算完才启动。

task 跑完即走、无法保留状态，需要跨调用保存状态时改用 actor。调用 `ActorClass.remote()` 会新建专属 worker 进程保存状态并返回 `ActorHandle`，同一句柄的方法调用共享这份进程内状态。

## task、actor 与 Placement Group 在容错和资源上各付各的账

需要一组 task 或 actor 同时拿到跨节点资源时，使用放置组（Placement Group）按 bundle 原子预留。三种原语的取舍对照如下：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **无状态 task** | 异步并行执行，默认对系统故障与指定应用异常自动重试 | 跑完即销毁，无法保留进程内状态 | 每次调用重复加载模型或重连外部服务 |
| **有状态 actor** | 独占 worker 进程保存状态，方法共享内存数据 | 默认崩溃不重启也不重试；显式声明的资源全程持续占用 | `DEAD` 实例随时间累积，或空闲 actor 长期占满资源 |
| **Placement Group** | 以 bundle 为单位跨节点原子预留一组资源 | 任一 bundle 放不下则整组 pending；删组强杀占用方 | 整组作业长期卡在 pending，删组后关联任务异常终止 |

actor 调度时默认要 1 个 CPU、运行后不再持有，但一旦显式声明资源就会在整个生命周期持续占着，调度灵活性低于 task。不需要状态时应优先用 task；需要 actor 容错必须显式设置 `max_restarts` 与 `max_task_retries`。

## 在 head 节点查 actor 状态汇总，对照预期即可发现未重建

在 head 节点（集群主节点 Pod）执行只读命令，查看各 actor 类的实例分布：

```bash
kubectl exec -it $HEAD_POD -- ray summary actors
```

输出按 Actor 类名分组汇总，列出每个类处于 `ALIVE`、`PENDING_CREATION`、`DEAD` 等状态的实例计数。将 `ALIVE` 数与代码创建的 actor 个数对照；若 `DEAD` 随时间持续累积，说明 actor 崩溃后没有被重建。

:::caution[三个最容易走错的调用误判]
- **把 `ActorClass.remote()` 的返回值直接传给 `ray.get()`** → 它返回的是用来定位和调用的 `ActorHandle`；调用 `handle.method.remote()` 拿到的才是 `ObjectRef`。
- **用 Python 类变量在多个 actor 实例间共享状态** → 每个 actor 跑在独立 worker 进程，类变量不互通；共享可变状态应放进单独 actor，把它的 `ActorHandle` 传给各方。
- **以为 Placement Group 放不下时会部分启动** → bundle 预留是原子的，缺一个就整组保持 pending；删除组还会强制杀死仍在使用它的 actor 与 task。
:::

**一句话复述。** `f.remote()` 立即返回 `ObjectRef`，`ActorClass.remote()` 返回 `ActorHandle`、再调方法才返回 `ObjectRef`；task 一次性跑完，actor 把状态留在进程里，两者靠 `ObjectRef` 串联。

**自检：连续写两次 `f.remote(x)`、最后才调用一次 `ray.get()`，两个 task 是否在 `ray.get()` 之前就已经开始并行执行？**

<details>
<summary>核对思路</summary>

是。`.remote()` 是异步非阻塞调用，发出后即提交到 worker 并行执行并立即返回 `ObjectRef`；`ray.get()` 只负责阻塞等待结果返回，而不是触发执行的开关。

</details>

下一站：[第 2 站 运行时与调度：Raylet 先筛后选，资源是令牌](/explain/ray/runtime-and-scheduling/)——远程调用发出去之后，看每个节点的 Raylet 如何接手并选机器。

**延伸阅读。**

- [Tasks](https://docs.ray.io/en/latest/ray-core/tasks.html) —— 无状态远程函数、依赖传递与自动重试机制。
- [Actors](https://docs.ray.io/en/latest/ray-core/actors.html) —— 有状态角色、ActorHandle 语义与重启配置。
- [Placement Group 调度](https://docs.ray.io/en/latest/ray-core/scheduling/placement-group.html) —— bundle 原子预留与生命周期规则。
