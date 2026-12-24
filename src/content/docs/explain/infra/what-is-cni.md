---
title: CNI 与网络命名空间：Pod 的网卡是谁装进去的
description: 网卡不是 kubelet 装的：1.24 之后由容器运行时建 netns、按节点上的 CNI 配置调用插件，把设备搬进去。
stage: budding
sidebar:
  order: 9
---

:::note[核心结论]
Pod 网卡不是 kubelet 装的。**1.24 移除 dockershim 后，由容器运行时建 netns、读配置并调用 CNI 插件搬入设备**；物理设备一次只归一个 netns，搬走后宿主视角消失。
:::

## 1.24 之后由容器运行时建 netns 并调用 CNI，kubelet 不再管装网卡

1.24 前 kubelet 靠内置 dockershim 管 CNI（带 `cni-bin-dir`、`network-plugin` 参数）；移除后 kubelet 只经容器运行时接口（Container Runtime Interface，CRI）对话，装网全由运行时执行。

containerd 与 CRI-O 默认从 `/etc/cni/net.d` 读配置、到 `/opt/cni/bin`（`CNI_PATH`）找二进制。文件不由 Kubernetes 发放，而由安装方（如 DaemonSet 部署 Multus）落盘到各节点（见[部署 runbook](/operate/infra/sriov-on-kubernetes/)）。

目录并非 CNI 规范规定，而是运行时实现约定，换运行时或版本须重新核对。

## 运行时靠环境变量和标准输入驱动插件，ADD 失败必补 DEL 清理

运行时执行插件二进制：参数走环境变量，配置走 stdin，结果走 stdout：

```text
ADD：建 sandbox netns → 传 CNI_COMMAND=ADD / 容器 ID / CNI_NETNS / CNI_IFNAME（中途失败停链并补 DEL）
DEL：传 CNI_COMMAND=DEL → 按插件列表逆序拆卸（须幂等，资源不在也返回成功）
CHECK：传 CNI_COMMAND=CHECK → 核验既有网络配置
```

因此日志中 `ADD` 失败后紧跟 `DEL` 属于正常回滚清理。

## 物理设备一次只属一个 netns，搬进 Pod 后宿主视角直接消失

netns 是接口归属单位：物理设备同一时刻只属一个命名空间，移入 Pod 后宿主初始命名空间 `ip -br link` 直接少一条。

容器内接口名由 `CNI_IFNAME` 指定（常为 `eth0`），地址由 IP 地址管理（IP Address Management，IPAM）插件重分，勿拿宿主旧名核对。同 Pod 容器共享 sandbox netns，共用 IP 与端口，彼此以 `localhost` 互通。

删 Pod 时 `DEL` 逆序执行：veth 随 netns 销毁，物理设备（如 SR-IOV VF）移回宿主初始命名空间（见[SR-IOV 是什么](/explain/infra/sriov-concepts/)）。

## 排障先分清错在运行时还是插件，用两条只读命令核对目录与接口

配置在而二进制缺，报错在 containerd / CRI-O（kubelet 只报 Pod 起不来）；插件失败则非零码退出并输出 error 结构。

```bash
ls /etc/cni/net.d /opt/cni/bin    # 运行时默认路径，以实际配置为准
ip -br link                       # 宿主上看不到已搬进 Pod 的物理接口
```

| 环节与主体 | 作用 | 约束与代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **建 netns（运行时）** | 为 Pod 建共享 sandbox | 同 Pod 共享 IP 与端口 | Pod 卡在 `ContainerCreating` |
| **找配置（运行时）** | 读 `/etc/cni/net.d` | 目录属运行时约定，换运行时须重核 | 运行时日志报 CNI 配置错误 |
| **调插件（运行时→插件）** | 按 `CNI_PATH` 调二进制 | 缺二进制报在运行时，插件错出非零码 | 运行时日志报缺二进制或 error |
| **搬设备（插件）** | 将 veth 或 VF 移入 netns | 物理设备离开宿主视角，须进 Pod 排障 | 宿主 `ip -br link` 找不到 VF |

:::caution[三个最容易踩的 CNI 误判]
- **Pod 没网卡只翻 kubelet 日志** → 1.24 移除 dockershim 后，装网络由容器运行时直接调用 CNI 完成，配置或二进制缺失的真实错误在 containerd / CRI-O 日志里。
- **在宿主跑 `ip -br link` 看不到 VF 就以为网卡掉了** → 物理设备同一时刻只归一个 netns，挂进 Pod 后宿主视角必然消失，排障必须进入 Pod 的命名空间。
- **看到 `ADD` 失败日志后面跟着 `DEL` 以为有人误删了 Pod** → CNI 规范要求 `ADD` 链中途失败后由运行时自动补调 `DEL` 做幂等清理，属正常回滚行为。
:::

**一句话复述。** 运行时建 netns，配置定插件，插件搬设备，设备只归一个命名空间；目录是运行时约定，设备搬走后排障必须进 Pod 的命名空间。

**自检：Pod 挂载了一块 SR-IOV VF 后成功启动，但你在宿主机执行 `ip -br link` 发现这块 VF 消失了；随后删除该 Pod，这块 VF 会怎么变化？如果是普通 veth 网卡呢？**

<details>
<summary>核对思路</summary>

SR-IOV VF 属于物理设备，搬进 Pod 的 netns 时从宿主初始命名空间消失；删除 Pod 触发 `DEL` 逆序拆卸后，VF 会被移回宿主机初始命名空间重新可见。而普通 veth 属于虚拟设备，会随命名空间一起销毁。

</details>

下一站：[Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/)——看如何用 Multus 和 NAD 给 Pod 点名挂载第二块网卡。

**延伸阅读。**

- [CNI Specification](https://github.com/containernetworking/cni/blob/main/SPEC.md) —— CNI 官方规范，定义 `ADD`/`DEL`/`CHECK` 协议、环境变量与错误返回格式。
- [Kubernetes Network Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/) —— Kubernetes 官方文档，说明 CRI 运行时与 CNI 插件的集成边界。
