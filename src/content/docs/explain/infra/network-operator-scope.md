---
title: Network Operator 与 SR-IOV Operator：谁建 VF，谁做 NAD
description: 只有 sriov-network-operator 会写 sriov_numvfs；network-operator 的 sriovDevicePlugin 只管装插件，NAD 也不是 Multus 产出的。
stage: seedling
---

把「给 Pod 一块网卡」拆开，是四件事依次发生：硬件和驱动先就位，VF 被建出来，VF 变成节点上可请求的资源名，最后 Pod 的网络命名空间里真的多出一张网卡。NVIDIA network-operator、sriov-network-operator、Multus 各自只占其中一段。把它们当成「三个都能配网卡的工具」去横向比较，就会一直问错问题——它们不在同一层，比不出谁强谁弱。

**先说清楚一件事。** `NicClusterPolicy` 里确实有个 `sriovDevicePlugin` 字段，名字容易让人以为它就是 SR-IOV 的全部。看类型：它的类型是 `*DevicePluginSpec`，与隔壁的 `rdmaSharedDevicePlugin` 完全一样，而这个结构只有两样东西——镜像信息和 `useCdi`。一个只描述「跑哪个设备插件镜像」的结构，装不下 VF 数量、选哪块网卡、绑哪个驱动。那些字段在 `SriovNetworkNodePolicy` 里，由 sriov-network-operator 读。所以 network-operator 的 `sriovDevicePlugin` 只是替你把这个插件装上，VF 一个都不建。

<figure class="atlas-figure">
  <img src="/diagrams/infra/network-operator-scope.svg" alt="四层能力矩阵：行是硬件与驱动、VF 生命周期、资源广告、网络装配，列是 multus-cni、sriov-network-operator、network-operator；只有 sriov-network-operator 在 VF 生命周期一栏有粗边" />
  <figcaption>图 1　四层里谁动手；只加粗的那一格会改节点。</figcaption>
</figure>

**资源广告这一层最容易被当成重复。** 两边跑的是同一族的 sriov device plugin，都读节点上已经存在的 VF，也都不硬编码资源名：network-operator 把你写在 `sriovDevicePlugin.config` 里的 JSON 原样塞进 ConfigMap，挂到 `/etc/pcidp`，资源名由那段 JSON 里的 `resourcePrefix` 和 `resourceName` 写出；sriov-network-operator 按每个 policy 的 `resourceName` 生成配置，前缀默认空。所以判据不是「集群里有没有两个插件」，而是「两边有没有写出同一个资源名」——同名才冲突，异名可以并存，各广告各自的池。

**最后一层才轮到 NAD。** Multus 不产出 NAD，没人引用它时它什么也不做；`SriovNetwork` 才产出 `type: sriov` 的 NAD，而 macvlan、host-device、IPoIB 这三类由 network-operator 的 `MacvlanNetwork`、`HostDeviceNetwork`、`IPoIBNetwork` 产出。推论很硬：任何 SR-IOV 路径都同时需要 sriov-network-operator 和一份 Multus，缺一个就断——前者给 VF 和配置，后者保证有人去读那份配置。两者的分工在[SR-IOV operator 的控制面](/explain/infra/sriov-operator-control-plane/)里逐个 CR 拆过。

**容易走错的地方。** 一是把 `isRdma: true` 当成 `rdmaSharedDevicePlugin` 的 selector 字段，它其实写在 `sriovDevicePlugin.config` 里，或者写成 policy 的 `isRdma`，作用都是给 VF 打开 RDMA；RDMA 共享插件的 selector 只有厂商、设备号、驱动、接口名、链路类型五项。二是把 `hostNetwork: true` 当成 Pod 的要求：它出现在 device plugin 的 DaemonSet 上，不在工作负载里，上游给 RoCE 的示例恰恰是用 macvlan 给 Pod 配网。三是以为非 Mellanox 集群里 network-operator 还在广告资源——它的 device plugin 带着 `pci-15b3.present` 节点选择器，非 MLX 节点上直接不跑，剩下的价值只有那三类 NAD 加一份 Multus。

**一句话复述。** 硬件和驱动可装可查，VF 只有 sriov-network-operator 会建，资源名由配置写出、同名才冲突，NAD 由 operator 产出、Multus 只转手。四层里最贵的一课是跨层借用：把「装插件」当成「建 VF」，把「广告了资源名」当成「网络已经配好」。来源：Mellanox/network-operator v26.1.0 的 `api/v1alpha1/nicclusterpolicy_types.go`、`pkg/state/state_sriov_dp.go`、`manifests/state-sriov-device-plugin/`、`example/crs/`；sriov-network-operator v1.7.0 的 `controllers/sriovnetworknodepolicy_controller.go`、`bindata/manifests/plugins/sriov-device-plugin.yaml`、`pkg/vars/vars.go`；k8s-rdma-shared-dev-plugin 的 `pkg/types/types.go` 与 README，核对日期为 2026-12-10。
