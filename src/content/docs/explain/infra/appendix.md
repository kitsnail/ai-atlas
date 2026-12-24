---
title: 附录 三条路线与术语速查
description: Pod 多网卡回包走错先查出口路由；SR-IOV 配置卡住先看控制面与排水；加速卡不可见先看上报链路。三条路线各带一个问题进门。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着问题来，走对应路线；三条都不像，再从第 1 站顺序读一遍。

## 路线 A　Pod 加了第二张网卡，不通或回包丢包

入口问题是「副网卡挂上了，但请求进得来、回包出不去，或者偶发丢」。

1. **先确认网卡是怎么进 Pod 的**：读 [CNI 与网络命名空间](/explain/infra/what-is-cni/)，弄清网卡由容器运行时调用插件搬进 netns，而不是 kubelet 装的。
2. **再看第二张网卡从哪来**：读 [Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/)，核对 Pod 注解点名的 NAD 是否存在、配置是否正确。
3. **副网卡的地址谁发的**：读 [附加网卡的地址从哪来](/explain/infra/secondary-address-ipam/)，确认 IPAM 形态（static、host-local、whereabouts、dhcp）与地址是否冲突。
4. **最后查出口**：读 [多网卡 Pod 的回包为什么可能走错](/explain/infra/pod-egress-routing/)，检查策略路由与 `rp_filter`。

不看：[SR-IOV 相关各页](/explain/infra/sriov-concepts/)（这条路线不涉及 VF）。

产出是一句话定位：断在网卡搬入、NAD 配置、地址发放，还是回包出口。

## 路线 B　SR-IOV 切 VF 后，节点反复排水重启，或 Pod 拿不到 VF

入口问题是「改了 VF 配置，节点为什么被排水甚至重启，Pod 为什么还是申请不到」。

1. **先搞清 VF 是什么**：读 [SR-IOV 是什么：PF、VF 与 numVfs](/explain/infra/sriov-concepts/)，确认 numVfs 与绑定的驱动。
2. **再看直通的边界**：读 [IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/)，核对 IOMMU 组与 ACS，VF 是否独立成组。
3. **分清谁建 VF**：读 [Network Operator 与 SR-IOV Operator 的分工](/explain/infra/network-operator-scope/)，排除把「装插件」当成「建 VF」的误解。
4. **逐个看 CR**：读 [SR-IOV operator 的控制面](/explain/infra/sriov-operator-control-plane/)，对照 Policy、NodeState 与 SriovNetwork 的期望与观测。
5. **最后看排水与重启**：读 [配置 VF 为什么要排水，甚至重启节点](/explain/infra/why-sriov-config-drains-nodes/)，判断重启次数是否按 generation 累计。

不看：[多租户隔离](/explain/infra/tenant-isolation-boundaries/)（与 VF 配置无关）。

产出是一句话定位：断在 VF 的物理前提、直通边界、控制面分工，还是排水策略。

## 路线 C　加速卡上报、注入与多租户隔离排障

入口问题是「节点明明有卡，Pod 调度不上去、拿不到设备，或者不同租户之间看起来不隔离」。

1. **先看标签**：读 [节点标签从哪来（NFD）](/explain/infra/node-feature-discovery/)，分三段核对 NodeFeature 与节点标签是否断在哪一段。
2. **再看上报与分配**：读 [扩展资源与 device plugin](/explain/infra/what-is-extended-resource/)，确认资源是否上报、是否被独占分配。
3. **看设备怎么进容器**：读 [容器设备接口（CDI）](/explain/infra/container-device-interface/)，确认运行时能否按设备名查到描述文件。
4. **需要按属性申领时**：读 [动态资源分配（DRA）](/explain/infra/dynamic-resource-allocation/)，检查 DeviceClass 与 ResourceClaim 的条件。
5. **坏卡与摘除**：读 [坏卡的证据与摘卡的判决](/explain/infra/device-observability/)，区分采集、判定与动作各自归谁。
6. **最后看隔离边界**：读 [多租户隔离的层次与边界](/explain/infra/tenant-isolation-boundaries/)，确认哪一层的边界真正画在那里。

不看：[SR-IOV 相关各页](/explain/infra/sriov-concepts/)，除非设备本身就是 VF。

产出是一张断点表：每个设备一行，写清断在上报、注入、申领、摘除还是隔离边界。

## 术语速查

只收 infra 正文里出现过、第一次读会挡路的词；说不清的，回对应页看。

| 词 | 一句话 | 对应页 |
| --- | --- | --- |
| 网络命名空间（netns） | Pod 独立的网络栈，网卡、路由表与策略规则都在其中 | [CNI](/explain/infra/what-is-cni/) |
| CNI | 运行时调用插件、把网卡搬进 netns 的规范 | [CNI](/explain/infra/what-is-cni/) |
| NAD | NetworkAttachmentDefinition，把一份 CNI 配置存成对象 | [Multus](/explain/infra/multus-and-network-attachment-definition/) |
| Multus | 按 Pod 注解点名 NAD，再转交具体插件执行的元插件 | [Multus](/explain/infra/multus-and-network-attachment-definition/) |
| IPAM | IP 地址管理插件，负责发出地址并记账 | [附加网卡地址](/explain/infra/secondary-address-ipam/) |
| whereabouts | 用 CRD 记账、可跨节点共享子网池的 IPAM | [附加网卡地址](/explain/infra/secondary-address-ipam/) |
| 策略路由（ip rule） | 按源地址等条件选择路由表，多网卡分表的基础 | [出口路由](/explain/infra/pod-egress-routing/) |
| rp_filter | 反向路径过滤；严格模式下反查不命中就丢包 | [出口路由](/explain/infra/pod-egress-routing/) |
| PF / VF | 物理功能与虚拟功能；VF 是独立的 PCIe 设备 | [SR-IOV 概念](/explain/infra/sriov-concepts/) |
| numVfs | 节点上 VF 的数量，由 sriov_numvfs 写入决定 | [SR-IOV 概念](/explain/infra/sriov-concepts/) |
| IOMMU | 限定设备 DMA 能访问的内存边界 | [IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/) |
| IOMMU 组 / ACS | 隔离的最小单位；开启 ACS 时每个 VF 独立成组 | [IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/) |
| VFIO | 把整组设备交给用户态的内核框架 | [IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/) |
| 扩展资源 | 设备插件上报的整数资源，独占分配，不能按小数分 | [扩展资源](/explain/infra/what-is-extended-resource/) |
| Device Plugin | 上报、分配设备并返回设备地址的插件接口 | [扩展资源](/explain/infra/what-is-extended-resource/) |
| CDI | 容器设备接口，按设备名查描述文件注入设备、挂载与环境变量 | [CDI](/explain/infra/container-device-interface/) |
| DRA | 动态资源分配，按设备属性申领而非按块计数 | [DRA](/explain/infra/dynamic-resource-allocation/) |
| ResourceClaim | DRA 中工作负载写明设备条件的申领对象 | [DRA](/explain/infra/dynamic-resource-allocation/) |
| NFD | Node Feature Discovery，检测硬件并贴成节点标签 | [NFD](/explain/infra/node-feature-discovery/) |
| NodeFeature | worker 写入、master 审核的自定义资源 | [NFD](/explain/infra/node-feature-discovery/) |
| SriovNetworkNodePolicy | 节点侧期望，声明 VF 数量与选用哪块网卡 | [SR-IOV 控制面](/explain/infra/sriov-operator-control-plane/) |
| SriovNetwork | 网络侧意图，由 operator 生成 NAD | [SR-IOV 控制面](/explain/infra/sriov-operator-control-plane/) |
| 排水（drain） | 驱逐节点上的 Pod，让节点能安全改动 | [排水与重启](/explain/infra/why-sriov-config-drains-nodes/) |
| 健康摘除 | 扣减可分配数量或打污点，使节点不再接收设备 Pod | [坏卡与摘卡](/explain/infra/device-observability/) |
| 噪声租户 | 占用过多资源、干扰同节点其他租户的负载 | [多租户隔离](/explain/infra/tenant-isolation-boundaries/) |
| PVC / PV | 命名空间内的卷申请与集群级的卷本体 | [多租户隔离](/explain/infra/tenant-isolation-boundaries/) |
