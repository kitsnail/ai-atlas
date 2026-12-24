---
title: 扩展资源与 device plugin：硬件怎么变成可调度的数字
description: 设备插件把 GPU、网卡这类硬件上报成节点上的扩展资源；Pod 拿到的是设备地址，再由网络插件变成网口。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
硬件进 Pod 必经四站：插件报数、调度器记账、kubelet 交地址、CNI 接网口。每一站交出不同产物，断在哪一站，Pod 的卡死位置与报错就落在哪一站。
:::

## 硬件变成 Pod 网口必须经过四站接力

以单根 I/O 虚拟化（Single Root I/O Virtualization，SR-IOV）切出的虚拟功能（Virtual Function，VF）为例，整条链路分四站串联：

```text
1. 上报：配置守护进程按 SriovNetworkNodePolicy 切出 VF → Device Plugin 经 ListAndWatch 报数量给 kubelet
2. 记账：kubelet 写入 Node.status.allocatable → 调度器按扩展资源整数配额选节点
3. 分配：kubelet 在建 PodSandbox 前调 Allocate → 返回 PCIDEVICE_<PREFIX>_<RESOURCE> 环境变量
4. 接线：Multus 读 NAD 注解并查 PodResources → 将 deviceID 交给 SR-IOV CNI 接入网口
```

设备插件（Device Plugin）不碰硬件切分，通常以 DaemonSet 跑在节点上，向 `/var/lib/kubelet/device-plugins/kubelet.sock` 注册后持续上报数量与健康状态。

## 扩展资源只做整数记账且不可超卖

报进 `allocatable` 的名字叫扩展资源（Extended Resource），属于 `kubernetes.io` 域之外的资源名（如 `nvidia.com/gpu`、`openshift.io/intelnics`），前缀由部署决定。

硬件设备无法拆成半块，因此申请值换算后必须是整数：`3`、`3000m` 合法，`0.5`、`1500m` 非法。

扩展资源不可超卖也不共享。`requests` 与 `limits` 同时写时必须相等，不等会被 API server 在创建阶段直接拒收；按惯例只写 `limits`，`requests` 自动取同值。

## kubelet 先交总线地址，再由 Multus 与 CNI 接网口

调度通过后，kubelet 在调用容器网络接口（Container Network Interface，CNI）前先执行插件的 `Allocate`，把设备节点、挂载和环境变量写入容器启动配置。

对 SR-IOV 而言，插件通过 `PCIDEVICE_<PREFIX>_<RESOURCE>` 交付外设互连（Peripheral Component Interconnect，PCI）地址（点换下划线、全大写，值形如 `0000:03:02.1`）。

SR-IOV operator 生成[网络附加定义](/explain/infra/multus-and-network-attachment-definition/)（NAD）时把资源名写进 `k8s.v1.cni.cncf.io/resourceName`；Pod 通过 `k8s.v1.cni.cncf.io/networks` 指向该 NAD。

Multus 从 `/var/lib/kubelet/pod-resources/kubelet.sock` 查出该 Pod 已分配的 PCI 地址，填入 `deviceID` 交给 SR-IOV CNI 完成接线。

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **Device Plugin 上报** | 经 `ListAndWatch` 将健康设备数写入 `allocatable` | 每类设备需独立维护 DaemonSet 插件 | 节点 `allocatable` 中压根没有该资源键 |
| **扩展资源整数记账** | 调度器按整数配额预留节点设备 | 设备独占，不可按小数切分或跨容器共享 | Pod 停在 Pending，事件报 `Insufficient` |
| **kubelet Allocate** | 建沙箱前绑定设备并注入环境变量/设备节点 | 仅交付总线地址，不负责建网口 | 容器创建失败，或容器内无设备环境变量 |
| **Multus + CNI 接线** | 查 PodResources 取地址并填 `deviceID` 建网口 | NAD 与 Pod 资源全名必须严格一致 | 卡在 ContainerCreating，报 `LoadConf(): VF pci addr is required` |

## 排障先查节点 allocatable，再核对插件与资源全名

两条只读命令先确认前两站是否走通（命名空间和标签按实际部署调整）：

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
kubectl get pods -n sriov-network-operator -l app=sriov-device-plugin -o wide
```

第一条输出形如 `map[openshift.io/intelnics:8 cpu:…]`（示例值），先看目标资源键是否存在且大于 0；第二条确认对应节点上的设备插件 Pod 处于 `Running`。

若前两站正常却卡在 ContainerCreating，重点核对三处命名：`SriovNetworkNodePolicy` 的 `resourceName` 写裸名，NAD 注解与 Pod 请求键必须写 `<前缀>/<resourceName>` 全名。

:::caution[三个最容易踩的扩展资源误判]
- **看到 `Insufficient` 就以为节点卡分完了** → 资源名压根没报进 `allocatable` 同样报 `Insufficient`，先查键是否存在。
- **以为 `Allocate` 阶段就把网卡建好了** → `Allocate` 只交出 PCI 地址等修改项，网口由随后的 Multus 与 SR-IOV CNI 接进去。
- **把 Policy 里的裸名直接填进 Pod 或 NAD** → 裸名与全名混用会导致查不到已分配设备，直接触发 `VF pci addr is required`。
:::

**一句话复述。** 插件报数，调度器记账，kubelet 先分配交地址，CNI 再接网口；代价是独占整数分配，需要按属性申领或共享时改走[动态资源分配（DRA）](/explain/infra/dynamic-resource-allocation/)。

**自检：Pod 提交后一直停在 `ContainerCreating`，事件报 `LoadConf(): VF pci addr is required`，断在四站里的哪一站？优先核对什么？**

<details>
<summary>核对思路</summary>

断在第四站（接线）：SR-IOV CNI 没从配置里拿到 `deviceID`。优先核对 NAD 的 `k8s.v1.cni.cncf.io/resourceName` 注解与 Pod `limits` 中的 `<前缀>/<resourceName>` 是否完全一致，确保 Multus 能从 PodResources 匹配到已分配的 PCI 地址。

</details>

下一站：[容器设备接口（CDI）是什么](/explain/infra/container-device-interface/)——看插件交出设备名后，运行时如何按描述文件把设备节点与挂载合进容器。

**延伸阅读。**

- [Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)：官方说明设备插件注册、ListAndWatch、Allocate 与 PodResources 接口的完整机制。
- [Kubernetes Extended Resources](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#extended-resources)：官方说明节点级扩展资源的命名、整数记账与 requests/limits 约束。
