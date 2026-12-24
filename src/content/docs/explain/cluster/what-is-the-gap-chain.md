---
title: 缺口链全貌：一块 GPU 从机箱到 Pod 能算
description: 训练 GPU 到 Pod 能算要依次跨过七道缺口，每道归不同组件管；最先没通的那一道，决定卡住的位置和症状。
stage: seedling
sidebar:
  order: 1
---

**这条链只有一个方向。**一块训练用的 GPU 要变成 Pod 里能算的资源，中间依次经过七道缺口：设备可见、上报、记账、分配、接线、地址、回包路由。后一道以前一道为前提，前一道没通，后面的缺口根本不会出现。所以排查时不必先猜组件，只需从第一道开始往下找，找到的第一道没通，就是断点。

前两道发生在节点上。驱动把卡变成系统里真正的设备，这一步由驱动和 GPU Operator（自动安装并维护驱动与运行时的控制器）管，驱动没就绪，后面都无从谈起。第二道是上报：设备插件（device plugin）以 DaemonSet 的形式跑在节点上，它向 kubelet 注册，再持续报告有几块、是否健康；kubelet 把数量写进节点的 allocatable，资源名如 `nvidia.com/gpu` 这类扩展资源（extended resource）才会在这里出现。

**第一个判断就在这里。**下面这条只读命令看的就是第二道：

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
```

输出是一个形如 `{"cpu":"64","memory":"512Gi","nvidia.com/gpu":"8"}` 的 JSON 对象（示例值）。对象里有资源名，说明设备已上报；没有，就断在第二道，去查驱动与设备插件，而不是调度器。第三道是记账，归调度器管。扩展资源只能是整数，调度器按 requests 预留，设备不共享也不超卖。所以资源名不出现，说明断在上报；资源名出现了却一直 Pending，事件里写着 `Insufficient`，才说明断在记账。

第四道是分配。调度通过后，kubelet 在创建容器前调用插件的 Allocate，把让容器拿到设备的修改项（环境变量、设备节点、挂载）交给容器。这一步结束时，Pod 手里拿到的是设备的凭证，它还没有网络。

训练还要过三道网络缺口，它们都落在 GPU 旁边那块计算网卡上。大规模训练的集合通信要靠远程直接内存访问（Remote Direct Memory Access，RDMA）直通网卡，所以每块 GPU 配一条 rail（一块计算网卡及其网络），这块网卡可以切成若干虚拟网卡（虚拟功能，Virtual Function，VF）来承接。第五道是接线：Multus（多网络 CNI 插件）读取网络附加定义（NetworkAttachmentDefinition，NAD）上的资源名，去 kubelet 查 Pod 已分到的设备，再交给 CNI 插件；断在这里，症状是容器起不来，报 `VF pci addr is required` 一类的错。第六道是地址：网卡有了接口，却还没有地址，地址要由 IP 地址管理（IPAM）从指定的网段里发出。第七道是回包：Pod 的 main 路由表通常放不下两条默认路由，要靠策略路由按源地址分表，每块网卡一张表，否则回包会从错误的网卡出去。

**最先断的，就是链上第一道没通的那一道。**越靠前的断点越早挡住后面。多数缺口一断就现症状：资源名不出现、Pending 加 `Insufficient`、容器创建失败、接线报错，依次往后。第六、七道则不同，地址或回包路由没配清楚时，网络层面的表现要到验收阶段才完整显现。最难查的是七道全部配好之后仍然降级的情形，它单独归在验收关，比如网卡地址索引取错、GPU 与虚拟功能错位，这些不卡在某一道，而是在全部配好后静默发生，后续页面再展开。

**一句话复述。**驱动见卡，插件报数，调度器记账，kubelet 交凭证，Multus 接网口，IPAM 发地址，策略路由管回包。

**延伸阅读。**[Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)；[NVIDIA GPU Operator 文档](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/index.html)。
