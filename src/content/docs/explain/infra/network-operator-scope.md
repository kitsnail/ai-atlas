---
title: Network Operator 与 SR-IOV Operator：谁建 VF，谁做 NAD
description: 只有 sriov-network-operator 会写 sriov_numvfs；network-operator 的 sriovDevicePlugin 只管装插件，NAD 也不是 Multus 产出的。
stage: budding
sidebar:
  order: 8
---

:::note[核心结论]
NVIDIA `network-operator`、`sriov-network-operator` 与 Multus 不在同一层：**只有 `sriov-network-operator` 会写 `sriov_numvfs` 建 VF**；`network-operator` 只管装插件与非 SR-IOV 类 NAD，Multus 只负责转手执行。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/network-operator-scope.svg" alt="四层能力矩阵：行是硬件与驱动、VF 生命周期、资源广告、网络装配，列是 multus-cni、sriov-network-operator、network-operator；只有 sriov-network-operator 在 VF 生命周期一栏有粗边" />
  <figcaption>图 1　四层里谁动手；只加粗的那一格会改节点。</figcaption>
</figure>

## NicClusterPolicy 只装设备插件，真正写 sriov_numvfs 的只有 SR-IOV Operator

把「给 Pod 一块网卡」拆开，是四个严格按顺序发生的层次，跨层横向比较只会问错问题：

```text
1. 硬件与驱动：装驱动、管网卡固件（network-operator）
2. VF 生命周期：写 sriov_numvfs 切出 VF 并绑驱动（仅 sriov-network-operator）
3. 资源广告：device plugin 扫描现有 VF，向 kubelet 广告可请求资源名
4. 网络装配：由对应 Operator 生成 NAD，Multus 读 NAD 调用 CNI 把网卡挂进 Pod
```

`NicClusterPolicy` 里虽有 `sriovDevicePlugin` 字段，但它的类型是 `*DevicePluginSpec`（与隔壁 `rdmaSharedDevicePlugin` 相同），仅包含镜像信息与 `useCdi`，根本装不下 VF 数量、选卡与驱动绑定。

那些配置都在 `SriovNetworkNodePolicy` 里，由 `sriov-network-operator` 消费。因此 `network-operator` 的 `sriovDevicePlugin` 只是替你部署设备插件，**一个 VF 都不建**。

## 两套设备插件能否并存看资源名是否冲突，而非插件个数

资源广告层最易被误认为「重复部署必冲突」。两边跑的是同一族 `sriov device plugin`，都只读节点上已经存在的 VF，且都不硬编码资源名。

`network-operator` 把 `sriovDevicePlugin.config` 中的 JSON 原样塞进 ConfigMap 挂到 `/etc/pcidp`，资源名由 JSON 的 `resourcePrefix` 与 `resourceName` 决定；`sriov-network-operator` 按各 Policy 的 `resourceName` 生成配置（前缀默认空）。

真正判据不是集群里有几个插件，而是**两边是否写出同一个资源名**：同名才冲突，异名可并存，各广告各自的资源池。

## NAD 由两家 Operator 按类型产出，Multus 只负责转手执行

Multus 不产出 NAD，没人引用它时什么也不做；`SriovNetwork` 产出 `type: sriov` 的 NAD，而 macvlan、host-device、IPoIB 三类由 `network-operator` 的 `MacvlanNetwork`、`HostDeviceNetwork`、`IPoIBNetwork` 产出。

因此任何 SR-IOV 路径都同时需要 `sriov-network-operator` 和一份 Multus，缺一就断——前者建 VF 并出配置，后者负责读配置调用 CNI。

| 组件 | 负责层次与作用 | 边界与代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **network-operator** | 装驱动、部署设备插件、产出 macvlan/host-device/IPoIB NAD | 不写 `sriov_numvfs`；device plugin 带 `pci-15b3.present` 选择器 | 非 Mellanox 节点插件不调度；误当其能建 VF |
| **sriov-network-operator** | 写 `sriov_numvfs` 建 VF、按 Policy 广告资源、产出 `type: sriov` NAD | 改 VF 触发节点排水/重启；依赖集群已有 Multus | 无 Multus 时 NAD 无人消费，Pod 只有默认网卡 |
| **multus-cni** | 读 Pod 注解指向的 NAD，串联调用对应 CNI 插件 | 不建 VF、不产出 NAD | 缺失时 Pod 注解被忽略，附加网卡不出现 |

用只读命令核对集群中两套控制面策略与实际渲染出的 NAD，确认谁在管哪一层：

```bash
kubectl get nicclusterpolicy,sriovnetworknodepolicy -A
kubectl get network-attachment-definitions -A
```

第一条核对驱动/插件策略与 VF 切分策略是否齐全；第二条确认对应命名空间下是否已生成目标类型的 NAD。

:::caution[三个最容易踩的跨层误判]
- **把 `isRdma: true` 写进 `rdmaSharedDevicePlugin` 的 selector** → 该字段属于 `sriovDevicePlugin.config` 或 Policy 的 `isRdma`（用于给 VF 开 RDMA）；RDMA 共享插件的 selector 只有厂商、设备号、驱动、接口名、链路类型五项。
- **把 `hostNetwork: true` 当成工作负载 Pod 的硬要求** → 它配在 device plugin 的 DaemonSet 上，不在业务 Pod 里；上游 RoCE 示例恰恰用 macvlan 给 Pod 配网。
- **以为非 Mellanox 集群里 `network-operator` 还在广告设备资源** → 它的 device plugin 带 `pci-15b3.present` 节点选择器，非 MLX 节点直接不跑，剩余价值仅限那三类 NAD 与一份 Multus。
:::

**一句话复述。** 硬件和驱动可装可查，VF 只有 `sriov-network-operator` 会建，资源名由配置写出、同名才冲突，NAD 由 Operator 产出、Multus 只转手。

**自检：某集群只部署了 NVIDIA `network-operator`（开启了 `sriovDevicePlugin`）和 Multus，没有装 `sriov-network-operator`，在未手工写 `sriov_numvfs` 的新节点上，Pod 能申请到 SR-IOV VF 吗？为什么？**

<details>
<summary>核对思路</summary>

不能。`NicClusterPolicy` 的 `sriovDevicePlugin`（类型 `*DevicePluginSpec`）只部署设备插件镜像，不会写 `sriov_numvfs` 去切分 VF；节点上没有现有 VF 可扫，资源池为空，且也没有 `SriovNetwork` 去产出 `type: sriov` 的 NAD。

</details>

下一站：[SR-IOV operator 的控制面](/explain/infra/sriov-operator-control-plane/)——逐个拆解 `SriovNetworkNodePolicy`、`SriovNetworkNodeState` 与 `SriovNetwork` 的读写分工。

**延伸阅读。**

- [NVIDIA Network Operator Overview](https://docs.nvidia.com/networking/display/cokan10/network+operator) —— 官方文档，说明 `NicClusterPolicy` 与各类网络插件的部署边界。
- [SR-IOV Network Operator](https://github.com/k8snetworkplumbingwg/sriov-network-operator) —— 官方仓库文档，说明 `SriovNetworkNodePolicy` 与 `SriovNetwork` 如何管理 VF 与 NAD。
