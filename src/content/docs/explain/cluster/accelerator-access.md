---
title: 加速器怎样从节点走到 Pod：四步接入
description: 设备要经过发现、报数、分配、放进容器四步才能被 Pod 申请到；前两步决定集群看得见几块，后两步决定容器用得上哪一块。
stage: seedling
sidebar:
  order: 2
---

**先认清四步。**一块 GPU 或网卡插在服务器上，到 Pod 能按名字申请到它，中间要过四步：节点认出设备，设备插件（device plugin）把它报成扩展资源（extended resource），分配时挑出具体的一块，最后由容器运行时把它放进容器。前两步决定集群「看得见有几块」，后两步决定容器「摸得着哪一块」。读完你应该能回答三个问题：节点怎么认出设备，资源名从哪来，分配之后还差哪一步。

第一步是认出设备，它分两层。底层是驱动：硬件要被系统识别、驱动装好，设备才算可用，这一层由管理员或 GPU Operator 负责。驱动之上，节点特征发现（Node Feature Discovery，NFD）检测硬件特征，把结果写成节点标签；GPU 场景下，GPU 特征发现（GPU Feature Discovery，GFD）也这样做。标签回答的是「这台机器上有什么」，Pod 可以用 nodeSelector 据此选节点。但标签只说有没有，不说能分几个，也不说此刻是否健康，所以它不能当容量来用。

第二步是报数，资源名的来历在这里。设备插件在节点上运行，向 kubelet 注册时带上资源名，名字按「厂商域名/资源类型」的形式写，例如 `nvidia.com/gpu`。kubelet 把它写进节点的可分配资源（allocatable），调度器只认 allocatable 里有的键。所以资源名既不是 Pod 自己猜的，也不是节点标签决定的，而是插件注册时给出的。注册与持续上报的细节见[扩展资源那一页](/explain/infra/what-is-extended-resource/)，这里不重复。

第三步是分配。调度器按 allocatable 选定节点之后，kubelet 在创建容器前调用插件的分配接口，插件从自己管理的设备里挑出具体的一块，交出一组描述，例如设备节点、环境变量。这一步只回答「这个容器用哪一块」，设备还没有真正出现在容器里。分配失败时，表现是容器创建阶段出错，而不是 Pod 停在 Pending。

第四步是放进容器，第三个问题的答案在这里：分配到运行时之间缺的，正是把描述变成容器里真实设备的那一步。插件交出的描述要由运行时落实，而各家运行时的接入方式不同，如果每家厂商为每种运行时各写一套插件，维护成本很高。容器设备接口（Container Device Interface，CDI）给出统一规范：设备用 JSON 或 YAML 文件描述，放在约定目录里，运行时按设备名找到文件，再据此更新容器配置。NVIDIA GPU Operator 自 v25.10.0 起默认用 CDI 为容器启用 GPU。这一步缺失时，分配已经成功，容器却起不来，或起来后看不到设备。

核心论断「资源名由插件报出，调度器只看它」可以当场验证。第一条命令看 allocatable：输出是一段 JSON 对象，键里有资源名，说明第二步已经完成；没有这个键，问题停在第一、二步，应去查驱动与插件，而不是去改 Pod。第二条看节点标签：如果装了 NFD 或 GFD，这里能看到它们写下的硬件标签，它们用于选节点，与 allocatable 的数量无关。命令如下：

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
kubectl get node <节点名> --show-labels
```

这条链路的代价是整数与独占：设备按整数计，分给一个容器就不能再给第二个。需要按比例或多人共享时，要用动态资源分配（Dynamic Resource Allocation，DRA）等另一条路径，本页不展开。安装驱动与插件的步骤也不在这里。

**一句话复述。**节点认出设备，插件报出名字，分配挑出具体一块，运行时把它放进容器。

**延伸阅读。**[Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)；[NVIDIA GPU Operator CDI 支持](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/cdi.html)。
