---
title: Multus 与 NetworkAttachmentDefinition：第二块网卡从哪来
description: Pod 默认只有一张网卡；NAD 把一份 CNI 配置存成对象，Pod 注解点名，Multus 再把它转交给具体插件执行。
stage: seedling
sidebar:
  order: 10
---

一个 Pod 默认只有一张网卡。创建时，运行时只从节点上取一份网络配置，照它的插件列表跑一遍就结束；配置里没写的网络，Pod 不会自己长出来。要第二张，得补上两样东西：一份还没被执行过的配置，和一句告诉运行时用哪份配置的点名。前者被存成集群对象——网络附加定义（NetworkAttachmentDefinition，NAD），后者写在 Pod 注解里，由 Multus 转交给具体插件执行——Multus 自己也是 CNI 插件，只是它调用的是别的插件。配置存 NAD、注解点名、Multus 转手、插件执行，这四步就是第二块网卡的来路。

先说默认为什么只有一张。容器网络接口（Container Network Interface，CNI）的约定里，运行时创建 Pod 沙箱时从 `/etc/cni/net.d` 取一份配置，按 `plugins` 列表逐个执行：每个插件是一个可执行文件，按 `type` 去 `CNI_PATH` 里找。列表里写几个就执行几个，默认只有主网络这一份。Multus 装进来时接管的正是这份入口配置（通常是 `00-multus.conf`），并有 thin 与 thick 两种部署架构：thin 模式由运行时直接调用 Multus 二进制（`type: multus`）；上游推荐、SR-IOV 场景常用的 Multus v4 thick 模式则由轻量 CNI shim（`type: multus-shim`）经本地 Unix socket 请求节点上的 `multus-daemon` 完成配置拉取与委派。配置字段上，v4 用 `clusterNetwork` 指定主 CNI（替代旧版的 `delegates`）。无论哪种模式，运行时调用的入口都变成了 Multus，Pod 能挂几张网卡从此由它决定。

第二样是配置本身。CNI 配置本来是节点上的一份 JSON，各节点各写各的，没法按 Pod 区分。NAD 把它变成 namespace 级的 Kubernetes 对象：`spec.config` 是一个字符串，里面装的就是那份 CNI JSON——`cniVersion`、`type`、`ipam` 都在。变成对象之后，配置能随 namespace 授权、能被注解引用、能被审计，这是它非做成对象不可的理由。SR-IOV 场景里这份配置不用手写：operator 把 `SriovNetwork` 的 `resourceName`、`vlan`、`ipam` 填进模板，渲染出 `type` 为 `sriov` 的 `spec.config`，再生成 NAD。

第三样是点名。注解 `k8s.v1.cni.cncf.io/networks` 告诉 Multus 用哪个 NAD：同 namespace 直接写名字（如 `sriov-net`），跨 namespace 写 `<namespace>/<name>`，多个网络用逗号分隔，`@<ifname>` 能指定容器里的接口名。要更细的控制，注解也可以写成 JSON 数组，每个元素带 `name`、`namespace`、`interface`、`ips`、`mac`。这是 Pod 与 Multus 之间唯一的入口，写错就断在这里。

Multus 拿到注解后，按名字取到 NAD、读出 `spec.config`，再按 CNI 的委派约定执行：同样的环境变量、完整的网络配置写进 stdin，调用 `type` 指定的可执行文件，结果从 stdout 读回；对具体插件来说，这次调用和自己被直接调用没有区别。代价是多一层：失败时要补一次 DEL 回滚，日志也分成 Multus 和插件两段。设备资源不会因为写了 NAD 就自动到手——NAD 上的 `k8s.v1.cni.cncf.io/resourceName` 只负责告诉 Multus 该查哪个资源，设备由 kubelet 按 Pod 的 requests 分配，Multus 取回地址填进 `deviceID`，这条链路见[扩展资源与 device plugin](/explain/infra/what-is-extended-resource/)。

写错时，错在哪一环看报错。注解里的名字或 namespace 对不上，Multus 取不到 NAD，报 `cannot find a network-attachment-definition`，并在 Pod 上记 `NoNetworkFound` 事件，CNI 当场中断，Pod 创建失败。NAD 找到了但它的 `resourceName` 和节点策略不一致，Multus 拿到了配置却查不到设备，`deviceID` 为空，插件报 `LoadConf(): VF pci addr is required`。前者是找不到配置，后者是找不到设备。核对用一条只读命令，看 `spec.config` 里装的是不是你要的那份、注解里的资源名对不对：

```bash
kubectl get net-attach-def -A -o yaml
```

| 环节 | 谁 | 看什么 | 断了的表现 |
| --- | --- | --- | --- |
| 点名 | Pod 注解 | `[ns/]name` 是否指到 NAD | `NoNetworkFound`，Pod 创建失败 |
| 取配置 | Multus | NAD 的 `spec.config` | 配置解析失败 |
| 转手 | Multus → 插件 | 环境变量与 stdin | 插件侧报错，日志分两段 |
| 用设备 | kubelet + sriov-cni | `resourceName` 与 requests | `VF pci addr is required` |

一句话复述：配置存 NAD，注解点名，Multus 转手，插件执行。两个代价要记住：多一层转发让排错要看两边日志；namespace 隔离默认关闭，跨 namespace 引用要么写全名，要么把 NAD 放在 `default`。

**延伸阅读。** [Multus CNI Configuration](https://github.com/k8snetworkplumbingwg/multus-cni/blob/master/docs/configuration.md) · [NPWG Kubernetes Network Custom Resource Definition De-facto Standard](https://github.com/k8snetworkplumbingwg/multi-net-spec)
