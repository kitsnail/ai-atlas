---
title: CNI 与网络命名空间：Pod 的网卡是谁装进去的
description: 网卡不是 kubelet 装的：1.24 之后由容器运行时建 netns、按节点上的 CNI 配置调用插件，把设备搬进去。
stage: seedling
sidebar:
  order: 9
---

Pod 里的网卡不是 kubelet 装进去的。一次 Pod 创建，容器运行时先建好一个网络命名空间（netns），再按节点上的一份配置调用外部程序——容器网络接口（Container Network Interface，CNI）插件，由插件把设备搬进这个命名空间。谁建、谁调、搬进去之后宿主上还剩什么，这三步各有一个容易认错的主体；认错了，排障就会去翻错人的日志。

第一步，谁建 netns、谁调插件。1.24 之前，kubelet 通过内置的 dockershim（替 Docker 做 CRI 翻译的适配代码）管 CNI，还带着 `cni-bin-dir`、`network-plugin` 两个参数；dockershim 随 1.24 移除后，kubelet 只通过容器运行时接口（Container Runtime Interface，CRI）跟运行时说话，装网络交给运行时自己做。containerd 的默认值是从 `/etc/cni/net.d` 读配置、到 `/opt/cni/bin` 找二进制，CRI-O 默认相同。这两样东西不由 Kubernetes 发放：谁安装 CNI，谁负责把二进制放进 `CNI_PATH`（运行时告诉插件的查找路径）、把配置写进 `conf` 目录——Kubernetes 集群通常以 DaemonSet 部署 Multus，安装动作就落在每个节点的这两个目录里（见[部署 runbook](/operate/infra/sriov-on-kubernetes/)）。这些路径也不是 CNI 规范规定的——规范只定义运行时和插件之间的接口，目录是各家运行时的实现约定，换运行时要重新核对。

第二步，插件被怎么调用。运行时执行二进制，环境变量里带 `CNI_COMMAND`（`ADD`、`DEL`、`CHECK`）、容器 ID、`CNI_NETNS`（那个命名空间的路径）和 `CNI_IFNAME`（容器里要用的接口名）；网络配置从 stdin 进，结果从 stdout 出。`ADD` 负责建接口或改接口，`DEL` 按插件列表逆序拆掉，且必须幂等——资源已经不在也要返回成功。`ADD` 中途任何一个插件失败，整条链停下，运行时再补一次 `DEL` 清理，所以失败后看到 `DEL` 是正常现象。

第三步，设备搬进去之后。netns 是接口的归属单位：一块物理设备同一时刻只属于一个命名空间，移进去之后宿主机的初始命名空间里就看不到它了，`ip -br link` 里直接少一条。容器里的接口名由 `CNI_IFNAME` 指定（通常是 `eth0`），地址由 IP 地址管理（IP Address Management，IPAM）插件重新分配，不要拿宿主上的旧名字去对。同一 Pod 的所有容器共享这个 sandbox 命名空间，所以它们看到同一个 IP、同一个端口空间，互相用 `localhost` 就能通。

删除时反向走一遍：`DEL` 逆序执行，虚拟设备（veth）随命名空间一起销毁，物理设备移回初始命名空间。SR-IOV 的 VF 属于后者——移进 Pod 时宿主看不到，Pod 删掉后回来，这段在[SR-IOV 是什么](/explain/infra/sriov-concepts/)里有图。

失败时先看是谁在报错。配置在、二进制不在，错在运行时，去看 containerd（或 CRI-O）的日志，kubelet 只会告诉你 Pod 起不来；插件自己失败则以非零码退出并输出 error 结构，日志里能看到插件名。两条只读命令足够定位：

```bash
ls /etc/cni/net.d /opt/cni/bin    # 运行时默认路径，以实际配置为准
ip -br link                       # 宿主上看不到已搬走的接口
```

| 环节 | 谁 | 看什么 | 断了的表现 |
| --- | --- | --- | --- |
| 建 netns | 容器运行时 | sandbox 是否建好 | Pod 卡在 ContainerCreating |
| 找配置 | 容器运行时 | `/etc/cni/net.d` | 运行时日志报 CNI 错误 |
| 调插件 | 运行时 → 插件 | `CNI_PATH` 下的二进制 | 二进制缺失，运行时日志报错 |
| 搬设备 | 插件 | 设备在哪个命名空间 | 宿主 `ip -br link` 里没有 |

一句话复述：运行时建 netns，配置定插件，插件搬设备，设备只归一个命名空间。两个代价：目录是运行时约定，换运行时（containerd 与 CRI-O）或换 CNI 版本都要重新核对；设备搬走后宿主工具看不到它，排障必须进 Pod 的命名空间。第二块网卡怎么点名，见[Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/)。

**延伸阅读。** [CNI Specification](https://github.com/containernetworking/cni/blob/main/SPEC.md) · [Kubernetes Network Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/)
