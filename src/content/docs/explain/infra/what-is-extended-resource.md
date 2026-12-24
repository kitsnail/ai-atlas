---
title: 扩展资源与 device plugin：硬件怎么变成可调度的数字
description: 设备插件把 GPU、网卡这类硬件上报成节点上的扩展资源；Pod 拿到的是设备地址，再由网络插件变成网口。
stage: seedling
sidebar:
  order: 1
---

一个 Pod 要一块由硬件切出来的网卡，从提交到能发包只经过四站：插件报数、调度器记账、kubelet 交地址、容器网络接口（Container Network Interface，CNI）接网口。四站断在哪，卡的位置不同：资源名压根不出现，说明设备没报上来；出现了却一直 Pending，是没分到；分到了，容器还可能因为拿不到设备地址起不来。记住这四站，比记住任何一个组件名都有用。

第一站是上报。单根 I/O 虚拟化（Single Root I/O Virtualization，SR-IOV）把一块物理网卡切成若干虚拟功能（Virtual Function，VF），每个 VF 在总线上像一块独立设备。切多少、切给谁，由节点上的配置守护进程按策略（SriovNetworkNodePolicy）执行；设备插件（Device Plugin）不碰硬件，只把已经存在的设备报给 kubelet。每类设备一个插件，通常以 DaemonSet 跑在节点上，向固定的 socket `/var/lib/kubelet/device-plugins/kubelet.sock` 注册，再用 ListAndWatch 持续报告有几个、是否健康。kubelet 把数量写进 allocatable，调度器才看得见。这一站只回答"有几个"。

第二站是记账。报上来的名字叫扩展资源（Extended Resource），是 `kubernetes.io` 域之外的资源名，`nvidia.com/gpu` 和 `openshift.io/intelnics` 都是，前缀由部署决定。一块设备切不成半块，所以数量换算后必须是整数：`3`、`3000m`（即 3）合法，`0.5`、`1500m`（即 1.5）不合法。扩展资源不可超卖：调度器按 requests 预留，设备又不共享，limits 写大等于超额、写小没有意义，因此两者同时出现时必须相等；不相等时 API server 在创建阶段就拒收，不会进 Pending。按惯例只写 limits，requests 自动取同值。资源名没出现，和出现了却 Pending，报的都是 `Insufficient`——先看 allocatable 里有没有这个键。

第三站是分配。调度通过后，kubelet 在创建 PodSandbox（调用 CNI）之前就会先调用设备插件的 Allocate。正因如此，kubelet 的 PodResources 接口才能在建网阶段向 CNI 插件和监控组件暴露已绑定的设备列表。Allocate 交出去的不是网口，而是让容器拿到设备的修改项：环境变量、设备节点和挂载，由 kubelet 写进容器的启动配置。SR-IOV 设备插件用 `PCIDEVICE_<PREFIX>_<RESOURCE>` 给出 PCI（Peripheral Component Interconnect）地址，变量名由资源名变形而来——点换成下划线、全部大写，值形如 `0000:03:02.1`。到这一站结束，Pod 手里只有一串总线地址。

第四站是接线。SR-IOV 的 operator（监听 SriovNetwork 这类自定义资源、替人写配置的控制器）生成[网络附加定义](/explain/infra/multus-and-network-attachment-definition/)（NetworkAttachmentDefinition，NAD）时，把资源名写进 `k8s.v1.cni.cncf.io/resourceName` 注解；Pod 的 `k8s.v1.cni.cncf.io/networks` 注解指向这个 NAD。Multus（自己不碰网卡、只负责调用别的 CNI 插件的元插件）读 NAD 上的资源名，向 kubelet 的 PodResources 接口（`/var/lib/kubelet/pod-resources/kubelet.sock`）查这个 Pod 已分配的设备，把地址填进交给 SR-IOV CNI 插件的配置，字段名就是 `deviceID`。插件读不到这个字段，就报 `LoadConf(): VF pci addr is required`。

四站里最容易错的是名字。`SriovNetworkNodePolicy` 里的 `resourceName` 是裸名，另外两处写它的全名：NAD 注解和 Pod requests 的键都是 `<前缀>/<resourceName>`。前缀对不上或裸名拼错，Pod 都会卡在 ContainerCreating。两条只读命令先确认前两站——第一条输出形如 `map[openshift.io/intelnics:8 cpu:…]`（示例值），看里面有没有你的资源名；第二条看设备插件 Pod 是否 Running，命名空间和标签按你的部署改。

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
kubectl get pods -n sriov-network-operator -l app=sriov-device-plugin -o wide
```

| 环节 | 谁 | 交出去的东西 | 断了的表现 |
| --- | --- | --- | --- |
| 上报 | 设备插件 → kubelet | 设备数量 | 资源名不出现 |
| 记账 | 调度器 | 节点与整数配额 | Pod Pending，事件 `Insufficient` |
| 分配 | kubelet + 插件 | PCI 地址（环境变量） | 容器创建失败 |
| 接线 | Multus + CNI 插件 | Pod 里的网口 | `VF pci addr is required` |

**一句话复述。** 插件报数，调度器记账，kubelet 先分配交地址，CNI 再接网口。这套机制的代价是独占：设备一旦分给 Pod，就不能被第二个容器共享，也不能按小数分；节点能调度多少，取决于插件上报的整数。扩展资源是目前的主路径，[动态资源分配（DRA）](/explain/infra/dynamic-resource-allocation/)是另一条路径。

**延伸阅读。**

- [Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)：官方说明设备插件注册、ListAndWatch、Allocate 与 PodResources 接口的完整机制。
- [Kubernetes Extended Resources](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#extended-resources)：官方说明节点级扩展资源的命名、整数记账与 requests/limits 约束。
