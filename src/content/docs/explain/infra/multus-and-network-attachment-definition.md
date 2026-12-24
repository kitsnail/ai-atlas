---
title: Multus 与 NetworkAttachmentDefinition：第二块网卡从哪来
description: Pod 默认只有一张网卡；NAD 把一份 CNI 配置存成对象，Pod 注解点名，Multus 再把它转交给具体插件执行。
stage: budding
sidebar:
  order: 10
---

:::note[核心结论]
Pod 默认只有一张主网卡。要挂第二张网卡，靠四步接力：**CNI 配置存进 NAD、Pod 注解点名、Multus 接管转手、具体插件执行**；写 NAD 不会自动分配硬件设备。
:::

## 配置存 NAD、注解点名、Multus 转手、插件执行

容器网络接口（Container Network Interface，CNI）约定：运行时建 Pod 沙箱时只从 `/etc/cni/net.d` 取一份入口配置，按 `plugins` 列表逐个调用 `CNI_PATH` 下的可执行文件，默认只有主网络。

Multus 安装后接管这份入口配置（通常为 `00-multus.conf`），把第二张网卡拆成四步接力：

```text
1. 存配置：CNI JSON（cniVersion / type / ipam）写进 NAD 的 spec.config
2. 点名：  Pod 注解 k8s.v1.cni.cncf.io/networks 指定 [ns/]name[@ifname]
3. 转手：  Multus 取 NAD 读配置，沿用环境变量并经 stdin 委派给目标插件
4. 执行：  目标插件建接口，结果从 stdout 返回；SR-IOV 需先由 kubelet 分配设备
```

Multus 有两种部署形态：thin 模式由运行时直接调用 Multus 二进制（`type: multus`）；上游推荐、SR-IOV 常用的 v4 thick 模式由轻量 `multus-shim` 经本地 Unix socket 请求 `multus-daemon` 完成拉取与委派。

配置字段上，v4 用 `clusterNetwork` 指定主 CNI（替代旧版 `delegates`）。无论哪种模式，运行时入口都指向 Multus，Pod 能挂几张网卡从此由它统筹。

网络附加定义（NetworkAttachmentDefinition，NAD）是 namespace 级对象，其 `spec.config` 为装有 CNI JSON 的字符串。做成对象后，配置可随 namespace 授权、被注解引用并被审计。

SR-IOV 场景无需手写 NAD：operator 将 `SriovNetwork` 的 `resourceName`、`vlan`、`ipam` 填进模板，自动渲染出 `type: sriov` 的 `spec.config` 并生成 NAD。

Pod 与 Multus 之间唯一的入口是注解 `k8s.v1.cni.cncf.io/networks`：同 namespace 写名字（如 `sriov-net`），跨区写 `<namespace>/<name>`，多网用逗号分隔，`@<ifname>` 指定接口名；复杂场景改用 JSON 数组（含 `name`、`namespace`、`interface`、`ips`、`mac`）。

## 四个环节各管一段，NAD 不等于设备到手

Multus 委派调用对目标插件完全透明，但多出一层转发与设备协同：NAD 上的 `k8s.v1.cni.cncf.io/resourceName` 只告诉 Multus 查哪个资源，设备须由 kubelet 按 Pod 的 `requests` 分配，再由 Multus 取回地址填进 `deviceID`，详见[扩展资源与 device plugin](/explain/infra/what-is-extended-resource/)。

| 环节 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **注解点名** | `networks` 注解指定目标 NAD 与接口名 | 默认不隔离 namespace，跨区需写全名或放 `default` | Pod 事件报 `NoNetworkFound`，创建中断 |
| **读取 NAD** | Multus 拉取 `spec.config` 解析 CNI JSON | 配置散落各 namespace，易与节点插件版本错配 | Multus 报配置解析失败或找不到 NAD |
| **Multus 转手** | 传环境变量与 stdin，调用具体插件并读 stdout | 失败需补 `DEL` 回滚，排障日志分成两段 | Multus 日志与底层插件日志各报一半 |
| **设备绑定** | kubelet 按 `requests` 分配，Multus 填 `deviceID` | NAD 注解资源名与节点策略不一致即空转 | 插件报 `LoadConf(): VF pci addr is required` |

## 现场先查 NAD 对象，再分清缺配置还是缺设备

排障先用一条只读命令核对集群里的 NAD，确认 `spec.config` 内容与注解里的资源名是否匹配：

```bash
kubectl get net-attach-def -A -o yaml
```

输出列出各 namespace 下的 NAD 及其 `metadata.annotations` 与 `spec.config`。把报错分成两类即可快速定位断点：

- **缺配置**：注解名字或 namespace 对不上，Multus 报 `cannot find a network-attachment-definition` 并记 `NoNetworkFound` 事件，CNI 当场中断。
- **缺设备**：NAD 已找到，但 `resourceName` 与节点策略或 Pod `requests` 不一致，`deviceID` 为空，插件报 `LoadConf(): VF pci addr is required`。

:::caution[三个最容易踩的多网卡误判]
- **在 Pod 注解里写了 NAD 就能自动分到 VF** → NAD 只提供网络配置；硬件设备必须由 Pod 声明 `requests`，经 kubelet 分配后 Multus 才能拿到 `deviceID`。
- **副网卡建失败只看底层 CNI 日志** → Multus 多了一层委派，找不到 NAD 在 Multus 侧就已中断，排障必须同时核对 Multus 与具体插件两段日志。
- **NAD 默认按 namespace 隔离，不用写全名** → namespace 隔离默认关闭，跨区引用必须写 `<namespace>/<name>`，或把共享 NAD 放在 `default`。
:::

**一句话复述。** 配置存 NAD，注解点名，Multus 转手，插件执行；排障先分清是找不到配置，还是 kubelet 没分到设备。

**自检：Pod 创建失败，事件出现 `LoadConf(): VF pci addr is required`，断在「取 NAD 配置」还是「设备分配与 resourceName 匹配」？**

<details>
<summary>核对思路</summary>

断在设备分配与 `resourceName` 匹配。该报错来自 `sriov-cni` 插件内部，说明 Multus 已找到 NAD 并完成转手，但按 NAD 的 `k8s.v1.cni.cncf.io/resourceName` 查不到 kubelet 分配的设备，导致 `deviceID` 为空。

</details>

下一站：[附加网卡的地址从哪来](/explain/infra/secondary-address-ipam/)——第二张网卡建出来之后，看 IPAM 如何发地址、防重名以及决定重建后的走向。

**延伸阅读。**

- [Multus CNI Configuration](https://github.com/k8snetworkplumbingwg/multus-cni/blob/master/docs/configuration.md) —— Multus thin/thick 架构与 `clusterNetwork` 等核心配置说明。
- [NPWG Kubernetes Network Custom Resource Definition De-facto Standard](https://github.com/k8snetworkplumbingwg/multi-net-spec) —— NAD 对象与 `k8s.v1.cni.cncf.io/networks` 注解规范。
