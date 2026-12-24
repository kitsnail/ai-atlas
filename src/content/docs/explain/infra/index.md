---
title: 基础设施怎么读：设备与网卡怎样穿过节点边界进入 Pod
description: 从容器网络与多网卡装配，到 SR-IOV 切分、设备直通、资源上报与控制面治理，这一领域拆解宿主机硬件进入 Pod 的全链路。
sidebar:
  order: 0
---

这个领域顺着一条主线展开：一块物理网卡或加速设备，如何跨过内核、运行时与 Kubernetes 控制面的层层边界，安全、可控地落进 Pod 里。建议从 Pod 网卡与多网卡基础读起，再进入硬件切分与设备分配，最后看 Operator 控制面、节点影响面与隔离治理。

<figure class="atlas-figure"><img src="/diagrams/infra/overview-map.svg" alt="宿主机硬件经三条主线进入 Pod 的基础设施总览图" /><figcaption>图 1　容器多网络、硬件切分直通与设备治理三条主线汇流关系。</figcaption></figure>

| 页 | 读完能说清 |
| --- | --- |
| [CNI 与网络命名空间](/explain/infra/what-is-cni/) | 网卡不是 kubelet 装的，而是容器运行时建 netns 并调用 CNI 插件搬进去的 |
| [Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/) | NAD 把第二张网卡的 CNI 配置存成对象，Pod 注解点名后由 Multus 委派执行 |
| [附加网卡的地址从哪来](/explain/infra/secondary-address-ipam/) | 附加网卡 IP 由 IPAM 插件在创建容器时发出，三种形态决定地址归属与重建走向 |
| [多网卡 Pod 的回包为什么可能走错](/explain/infra/pod-egress-routing/) | 回包出口不看入接口，而由 ip rule 命中的路由表与其中默认路由决定 |
| [SR-IOV 是什么：PF、VF 与 numVfs](/explain/infra/sriov-concepts/) | 网卡在硬件层切出独立 PCIe 设备 VF，数量看 numvfs，用法看绑定的驱动 |
| [IOMMU 与 VFIO：设备直通为什么需要边界](/explain/infra/iommu-and-vfio/) | IOMMU 划定设备 DMA 边界，隔离最小粒度是 IOMMU 组，开启 ACS 时 VF 独立成组 |
| [扩展资源与 device plugin](/explain/infra/what-is-extended-resource/) | 硬件经上报、记账、分配、接线四站变成 Pod 里的设备与网口 |
| [容器设备接口（CDI）是什么](/explain/infra/container-device-interface/) | 运行时按设备名查 CDI 描述文件，将设备节点、挂载与环境变量注入容器 |
| [动态资源分配（DRA）](/explain/infra/dynamic-resource-allocation/) | 申请从按块计数转向按设备属性申领，DeviceClass 划边界、ResourceClaim 写条件 |
| [节点标签从哪来（NFD）](/explain/infra/node-feature-discovery/) | nfd-worker 检测硬件写 NodeFeature，nfd-master 汇总贴成节点标签供调度使用 |
| [Network Operator 与 SR-IOV Operator 的分工](/explain/infra/network-operator-scope/) | 只有 sriov-network-operator 会建 VF，network-operator 只管装插件，三者不在同一层 |
| [SR-IOV operator 的控制面](/explain/infra/sriov-operator-control-plane/) | 节点侧 Policy 到 NodeState、网络侧 SriovNetwork 到 NAD，各管期望与观测 |
| [配置 VF 为什么要排水与重启节点](/explain/infra/why-sriov-config-drains-nodes/) | 改 VF 会打断在用 Pod 甚至触发内核或固件重载，排水与重启按改动类型与上限受控 |
| [坏卡的证据与摘卡的判决](/explain/infra/device-observability/) | 采集、判定、动作三段各归其主，越靠近硬件证据越早，越靠近控制面判决越重 |
| [多租户隔离的层次与边界](/explain/infra/tenant-isolation-boundaries/) | 控制面、网络、存储、沙箱与节点边界各自独立，跨层隔离不会自动成立 |
| [附录：三条路线与术语速查](/explain/infra/appendix/) | 按排障问题分流到对应子页，附基础设施高频术语速查 |
