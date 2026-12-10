# 三组件能力边界：研究笔记

研究对象：`k8s-in-action` 仓库里的 `network/network-operator`、`network/sriov-network-operator`、`network/multus-cni`。

本文件是工作笔记，不进站点构建。结论成熟后拆成 `explain/` 页面。

标注约定沿用站点 decide 页：✓ 有源码或文档原文支撑，△ 由源码推断，？ 未取证。

## 问题清单

用户对「这三个组件提供的能力」仍有疑问，拆成八个可独立回答的问题：

1. 能力分几层？每个组件覆盖哪几层？
2. `network-operator.sriovDevicePlugin` 与 `sriov-network-operator` 自带的 device plugin 是同一个东西吗？
3. `network-operator` 到底会不会生成 NAD？
4. `sriov-network-operator` 为什么需要外部 Multus？能不能用 `network-operator` 自带的那套？
5. `rdma/hca` 与 SR-IOV VF 是什么关系？RoCE 为什么要求 `hostNetwork`？
6. 非 Mellanox 网卡的集群里，`network-operator` 还有价值吗？
7. `network-operator` 的三条网络产品线（IPoIB / macvlan / hostdevice）各依赖什么？
8. 三者能否共存、共存的前提是什么？

## 先纠正一处旧结论

**`network-operator` 会生成 NAD。** 此前在 `k8s-in-action` 的 README 里写的「也不生成 NAD」不准确。

证据（v26.1.0）：

- `api/v1alpha1/macvlannetwork_types.go`：`MacvlanNetworkStatus` 字段 `MacvlanNetworkAttachmentDef`，注释是「Network attachment definition generated from MacvlanNetworkSpec」（✓）
- `api/v1alpha1/ipoibnetwork_types.go`、`hostdevicenetwork_types.go`：同构的 `IPoIBNetworkAttachmentDef`、`HostDeviceNetworkAttachmentDef`（✓）
- `pkg/state/state_macvlan_network.go`：渲染结果 `objs[0]` 的 kind 必须是 `NetworkAttachmentDefinition`，否则返回 `no NetworkAttachmentDefinition object found`（✓）
- `README.md` 第 142–143 行：「It is translated by the Operator to a `NetworkAttachmentDefinition` instance」（✓）
- `manifests/` 下存在 `state-macvlan-network`、`state-ipoib-network`、`state-hostdevice-network` 三个目录（✓）

正确的表述是：**它会生成 NAD，但只生成 macvlan / ipvlan 之外的 host-device、IPoIB、macvlan 三类，不生成 `type: sriov` 的 NAD。**

## 四层能力矩阵

把「给 Pod 一块网卡」拆成四层，三个组件各占不同的格子：

| 层 | 做什么 | multus-cni | sriov-network-operator | network-operator |
| --- | --- | --- | --- | --- |
| L1 硬件 | PF 存在、驱动支持 SR-IOV、`sriov_totalvfs` | — | 只读检查 | 只读检查、可装 OFED 驱动 |
| L2 VF 生命周期 | 写 `sriov_numvfs`、绑驱动、必要时重启 | — | **唯一会做的组件**（config daemon） | **不做** |
| L3 资源广告 | device plugin → 节点 allocatable | — | 自带 `sriov-device-plugin` | `rdmaSharedDevicePlugin`、`sriovDevicePlugin`、`nicFeatureDiscovery` |
| L4 网络装配 | NAD（配置）+ Multus（转手）+ CNI 插件（执行） | 只做 Multus，不产出 NAD | 产出 `type: sriov` 的 NAD | 产出 macvlan / host-device / IPoIB 的 NAD，可自带 Multus |

### L2 为什么只有 sriov-network-operator 能做

决定性证据是类型定义本身：`NicClusterPolicySpec` 里 `sriovDevicePlugin` 的字段类型是 `*DevicePluginSpec`，与 `rdmaSharedDevicePlugin` **完全相同**（✓，`api/v1alpha1/nicclusterpolicy_types.go` 第 342–360 行附近）：

```go
RdmaSharedDevicePlugin  *DevicePluginSpec `json:"rdmaSharedDevicePlugin,omitempty"`
SriovDevicePlugin       *DevicePluginSpec `json:"sriovDevicePlugin,omitempty"`
```

`DevicePluginSpec` 只包含 `ImageSpecWithConfig` 和 `UseCdi`（✓，同文件）。一个纯粹描述「跑哪个设备插件镜像」的结构，不可能携带 VF 数量、PF 选择、驱动绑定这些字段。对比 `SriovNetworkNodePolicy` 的 `numVfs`、`nicSelector`、`deviceType`（见 explain/infra/sriov-operator-control-plane.md），差别一目了然。

旁证：`SecondaryNetworkSpec` 只有 `Multus`、`CniPlugins`、`IPoIB` 三个字段（✓，`nicclusterpolicy_types.go` L217–221），整个 `NicClusterPolicySpec` 里没有任何 `sriovNetworkOperator` 字段（✓）。

### L4 的关键区分

- **Multus**：不产出 NAD，只读 NAD。没有 NAD 引用它时，它什么也不做。
- **sriov-network-operator**：`SriovNetwork` → `type: sriov` 的 NAD，`spec.config` 里的 `deviceID` 由 Multus 从 PodResources 回填。
- **network-operator**：`MacvlanNetwork` / `HostDeviceNetwork` / `IPoIBNetwork` → 对应 `type` 的 NAD。三者都不可能产出 `type: sriov`。

推论：**任何一条 SR-IOV 路径都绕不开 sriov-network-operator**，因为只有它能写出 `type: sriov` 的配置，也只有它会把 VF 建出来。（✓）

## Q4：Multus 的「必需」指的是哪一种

`sriov-network-operator` 自身不带 Multus，它的 NAD 要有人读。但这里没有规定必须是独立的 `multus-cni` —— **只要集群里有任意一份 Multus 在写 `/etc/cni/net.d/00-multus.conf` 即可**，包括 `network-operator` 通过 `secondaryNetwork.multus` 装的那份（thin）。

所以正确的说法是：

- sriov-network-operator 依赖「一份 Multus」，不依赖「`multus-cni` 这个仓库的部署方式」；
- 三条路径里真正的互斥只有一条：**同一集群只能有一份 Multus**，因为两者都写同一个 `00-multus.conf`。（✓，见 `k8s-in-action` network/README.md 互斥第 1 条）

区别在实现上：`multus-cni` 用 thick（常驻 `multus-daemon`），`network-operator` 用 thin（`/thin_entrypoint` + `--cleanup-config-on-exit`）。功能等价，排障命令不同。（✓）

## Q5：RDMA 与 SR-IOV

- `rdmaSharedDevicePlugin` 广告的是 RDMA 设备（`rdma/hca`），默认指向宿主上的 HCA / PF 的 `mlx5_*` 设备，**不需要 SR-IOV**。（✓）
- **`isRdma: true` 不属于 `rdmaSharedDevicePlugin`。** v26.1.0 官方示例里它出现在 `sriovDevicePlugin.config` 的 `resourceList[].selectors` 下（`example/crs/mellanox.com_v1alpha1_nicclusterpolicy_cr-full.yaml:68-80`，第 76 行）；同一文件里 `rdmaSharedDevicePlugin` 的 config 只有 `vendors` / `deviceIDs`（第 51–63 行）。上游 k8s-rdma-shared-dev-plugin 的 selector 字段表只有 vendors / deviceIDs / drivers / ifNames / linkTypes，没有 `isRdma`（`pkg/types/types.go:48-52`，README「Devices Selectors」）。（✓）
- VF 上的 RDMA 走的是另一条路：`SriovNetworkNodePolicy.spec.isRdma` 被 sriov-network-operator 填进 device plugin 配置的 `NetDeviceSelectors.IsRdma`（`controllers/sriovnetworknodepolicy_controller.go:612`），VF 由它自己先建好。（✓）
- `hostNetwork: true` 出现在 **device plugin 的 DaemonSet** 上，不在工作负载 Pod 上：network-operator `manifests/state-rdma-shared-device-plugin/0060_rdma-shared-dev-plugin-ds.yaml:29`；sriov-network-operator `bindata/manifests/plugins/sriov-device-plugin.yaml:35`；上游 k8s-rdma-shared-dev-plugin `deployment/k8s/base/daemonset.yaml:15`。（✓）
- 「RoCE 要求 Pod 用 `hostNetwork: true`」**没有找到官方原文，且与上游示例相反**：rdma-shared-dev-plugin 的 README 在 RoCE 章节给的是用 macvlan 给 Pod 配网的例子（「The device plugin can be used with macvlan for RoCE」），Pod 不是 hostNetwork。（？，原结论作废）
- IB 场景不需要 Multus，也不需要 NAD：`rdma/hca` 是设备资源，走的是 device plugin + 挂载设备节点，不是 CNI 装接口。（✓，与 L3/L4 分层一致）

## Q6：非 Mellanox 集群

- device plugin 的 DaemonSet 有 `feature.node.kubernetes.io/pci-15b3.present: "true"` 选择器（✓，`manifests/state-sriov-device-plugin/0030-sriov-dp-daemonset.yaml:35-37`；`15b3` 是 Mellanox 的 PCI vendor ID）。所以在非 MLX 节点上，它不会运行，也就不会广告任何资源。
- 但 `MacvlanNetwork`、`IPoIBNetwork`、`HostDeviceNetwork` 这三类 CR 只渲染 NAD，不带厂商选择器。（✓）`HostDeviceNetworkSpec` 只有 `networkNamespace` / `resourceName` / `ipam` 三个字段（`api/v1alpha1/hostdevicenetwork_types.go:29-36`）；state 只渲染一个 NAD（`pkg/state/state_hostdevice_network.go:128-152`），模板里既没有 nodeSelector 也没有厂商判断（`manifests/state-hostdevice-network/0010-hostdevice-net-cr.yml`，全文 14 行）。
- 结论：**非 MLX 集群里，`network-operator` 的价值退化为「一个带 nvIpam 的 NAD 生成器 + 一份 Multus」**，而这两件事用 `multus-cni` 加手写 NAD 也能做。这解释了为什么国内通用集群里见不到它。（△）

## 七、三条产品线的依赖链

| 路径 | 需要的组件 | 需要 SR-IOV | 需要 NAD | 走哪层 |
| --- | --- | --- | --- | --- |
| IB / RoCE 直用宿主 HCA | network-operator（`rdmaSharedDevicePlugin`） | 否 | 否 | L3 |
| InfiniBand over IP | network-operator（`secondaryNetwork.ipoib` + `IPoIBNetwork`） | 否 | 是（ipoib 类型） | L4 |
| macvlan + 独立 IP 段 | network-operator（`secondaryNetwork.multus` + `cniPlugins` + `nvIpam` + `MacvlanNetwork`） | 否 | 是（macvlan 类型） | L4 |
| SR-IOV VF（任意厂商） | sriov-network-operator + 任一份 Multus | 是 | 是（sriov 类型） | L2 + L4 |

## 八、共存判定

三条规则来自能力矩阵，不来自产品文档：

1. **一份 Multus**：`multus-cni` 与 `secondaryNetwork.multus` 二选一。（✓ 两者都写 `00-multus.conf`）
2. **一张 PF 一个 VF 管理者**：`SriovNetworkNodePolicy` 与手工 `echo N > sriov_numvfs` 不能共存；`network-operator` 不写这里的任何一个字节，所以它不参与这条竞争。（✓）
3. **一个资源名一个广告者**（原表述「一个 VF 一个 device plugin」需改写）。两个 sriov device plugin 都不硬编码资源名：network-operator 那份把用户在 `NicClusterPolicy.spec.sriovDevicePlugin.config` 里写的 JSON 原样塞进 ConfigMap（`pkg/state/state_sriov_dp.go:153-163`、`manifests/state-sriov-device-plugin/0010-sriov-dp-configmap.yaml:14-21`），资源名由 JSON 里的 `resourcePrefix` + `resourceName` 决定；sriov-network-operator 那份按 policy 的 `resourceName` 生成（`controllers/sriovnetworknodepolicy_controller.go:609-611`），前缀取自 `--resource-prefix`，默认空（`bindata/manifests/plugins/sriov-device-plugin.yaml:74`、`pkg/vars/vars.go:74-75`）。所以判据不是「集群里有没有两个插件」，而是「两边配置有没有写出同一个资源名」：只有 `nvidia.com/hostdev` 这类名字两边都写时才会撞，名字不同时两者可以并存，各广告各自的池。（✓ 资源名来源；△ 重名后的具体后果——两个插件都从同一批节点 VF 里分，没有任何协调机制）

## 取证结果（2026-12-10 复核）

四条待验证项逐条给出结论。凡是「文件:行」，行号对 `Mellanox/network-operator` v26.1.0 与 `k8snetworkplumbingwg/sriov-network-operator` v1.7.0 的 tag 检出。

1. **`sriovDevicePlugin.config` 怎么到 DaemonSet：原样透传，资源名由用户写死。** State 把整个 `cr.Spec.SriovDevicePlugin` 塞进渲染数据（`pkg/state/state_sriov_dp.go:153-163`）；模板把 `.CrSpec.Config` 当作字符串写进 ConfigMap 的 `config.json`（`manifests/state-sriov-device-plugin/0010-sriov-dp-configmap.yaml:14-21`）；DaemonSet 把它挂到 `/etc/pcidp`（`0030-sriov-dp-daemonset.yaml:86-88`、卷定义 `:123-128`）。operator 不解析也不改写这份 JSON。资源名 = JSON 里的 `resourcePrefix` + `resourceName`，示例是 `nvidia.com` + `hostdev`（`example/crs/mellanox.com_v1alpha1_nicclusterpolicy_cr-full.yaml:68-80`）。**结论：不撞名就不互斥，第三条规则已按此改写。**
2. **`isRdma: true` 的归属纠正。** 见「Q5」段：它属于 SR-IOV device plugin 的 selector（同示例第 76 行），不是 `rdmaSharedDevicePlugin` 的字段。
3. **RoCE 的 `hostNetwork` 降级为 `？`。** 只找到 device plugin DaemonSet 上的 `hostNetwork: true`（三处源码位置见 Q5）；「Pod 必须 hostNetwork」没有官方原文，且上游 RoCE 示例用的是 macvlan。
4. **`HostDeviceNetwork` 无厂商选择器。** 见「Q6」段三处证据。

仍未取证（保持 `？`）：重复资源名在 kubelet 侧的具体报错形态；`hostNetwork` 的 DaemonSet 究竟是「需要读宿主设备」还是「RoCE 排障约定」，官方没有正面解释。

## 出处

- `Mellanox/network-operator` v26.1.0：`api/v1alpha1/{nicclusterpolicy,macvlannetwork,ipoibnetwork,hostdevicenetwork}_types.go`、`pkg/state/state_macvlan_network.go`、`manifests/`、`README.md`
- `k8snetworkplumbingwg/sriov-network-operator` v1.7.0：CRD 与 controller 源码
- 站点已有页面：`explain/infra/{what-is-cni,what-is-extended-resource,sriov-concepts,sriov-operator-control-plane,multus-and-network-attachment-definition}.md`

核对日期：2026-12-10。
