---
title: GPU Operator 怎么把一套组件装上节点：装归它，配在哪条线断开
description: GPU Operator 替你把驱动、工具包、设备插件等组件以 Pod 铺到每台 GPU 节点；驱动一碰宿主机，责任就回到你这边。
stage: seedling
---

训练节点要跑起来，先得凑齐一整套 GPU 软件组件。NVIDIA GPU Operator（一个按依赖顺序自动调谐的控制器）做的，是把这套组件以 Pod 的形式铺到每台 GPU 节点上。本页只走一条线：谁装、按什么先后、责任在哪里断开。装（install）和配（configure）是两件事，后文每一段都在回答其中一个。

**清单归它装。** 默认安装会在每台 GPU 工作节点上部署六类东西：驱动（默认以容器形式运行，装的是 open 内核模块驱动）、设备插件（device plugin，把设备报给 kubelet，变成 Pod 能按名字申请的资源）、NVIDIA Container Toolkit（容器运行时工具包）、GFD（GPU Feature Discovery，负责给节点打标签）、DCGM 监控与 MIG Manager。清单带「等」字，还随版本变化。不归它装的有两样：宿主机的操作系统与内核，以及节点特征发现（NFD）的部署——NFD 是它的依赖，默认由它部署，集群里已有 NFD 就必须关掉这一项。

**顺序是依赖卡出来的。** 官方没有给顺序表，只能从依赖句里读出先后：NFD 排在最前（据依赖句的推断）；驱动的 DaemonSet 与工具包 Pod 成功起来后，其余组件才会起来；其余组件还会等内核模块初始化完成再启动。顺序之所以不能换，是因为设备插件要报的是已经被驱动加载好的 GPU（推断，官方未直接写出这一层因果）：驱动没好，插件报上来的设备就不存在，后面的组件跟着空转。

<figure class="atlas-figure">
  <img src="/diagrams/gpu/operator-orchestration.svg" alt="NFD 先起，驱动就绪后其余组件才起" />
  <figcaption>图 1　谁等谁：驱动这道门没开，后面一列都不启动。</figcaption>
</figure>

**责任在驱动这一线断开。** 驱动贴的是宿主机，于是出现一串条件：用 ClusterPolicy 配驱动时，所有跑 GPU 负载的节点必须同一 OS 版本；部分发行版的驱动容器只支持特定内核版本；还要关掉自动内核更新。Operator 换不掉这些条件，它们由你维持。若宿主机上已有预装驱动，这一段责任整段交回你手里：Operator 只管容器化驱动的生命周期，把 driver.enabled 设为 false 即可明确关掉驱动部署。没有显式关闭时，驱动 Pod 的 init 容器会检测到预装驱动，并在节点上留下一个表示宿主机驱动已就绪的标记，驱动 Pod 随之终止且不再调度回该节点，Operator 转而去起其它组件。

**代价是特权。** 驱动容器与工具包需要 privileged、hostPID、hostIPC，才能访问主机文件系统、重启 containerd、加载和卸载内核模块，所以 Operator 的命名空间只该由管理员访问。接管这些动作要拿特权来换，节点条件被收紧也由此而来，两者是同一笔账。

**装好了但没生效，按这条线倒着查。** 先看各组件 Pod 的状态，再看节点上是否留下了那个表示宿主机驱动已就绪的标记。分界点在驱动：驱动这一段不 Running，后面的工具包与设备插件都起不来；驱动被跳过，说明宿主机已有驱动，该回到 driver.enabled 那一条。

```bash
kubectl get pods -n gpu-operator -o wide
kubectl describe node <节点名>
```

第一条看驱动 DaemonSet 与工具包 Pod 是否 Running；若它们不在，后面的组件大多不会出现。第二条在 Labels 与 Events 里找与驱动相关的标签和事件。本页不写标签键名，请以你所装版本的官方文档为准，核对时确认它表示的是「宿主机驱动已就绪」。命名空间按你的部署改，上面用的是常见默认值。

**一句话复述。** Operator 替你装组件、按依赖排先后，驱动贴着宿主机，所以装在哪、配没配对，最后要看你那一半。

来源：chip-to-cluster 的对应页面与正文引用的官方文档。
