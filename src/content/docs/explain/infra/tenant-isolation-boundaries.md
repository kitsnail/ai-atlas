---
title: 多租户隔离：边界画在哪一层，机制就只到那一层
description: Kubernetes 的租户隔离由几条各自画在一层上的边界组成，每条只挡住它所在层的事，跨层的隔离不会自动成立。
stage: budding
sidebar:
  order: 7
---

:::note[核心结论]
共享集群的租户隔离不是单个开关，而是**控制面、网络、存储、沙箱、节点**五条分层边界。每条机制只守住所在层，跨层不会自动成立，主网策略也管不到高速副网卡。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/tenant-isolation-boundaries.svg" alt="左侧五条边界按层叠放，右侧 Multus RDMA/SR-IOV 副网卡不受 NetworkPolicy 覆盖，需由底层网络隔离" />
  <figcaption>图 1　五条边界各画在哪一层，以及高速副网卡为什么必须靠底层网络隔离。</figcaption>
</figure>

## 五条隔离边界各管一层，跨层不会自动成立

读任何多租户隔离方案，先问边界画在哪一层，再问这一层挡得住什么、挡不住什么。五条边界由上到下各自覆盖一层：

```text
控制面：namespace + RBAC        → 圈住命名空间内 API 操作权
网络层：NetworkPolicy           → 钉在主网 L3/L4 地址与端口
存储层：namespace 级 PVC        → 按命名空间划出卷申请
沙箱层：OS 虚拟化（容器）        → 隔开进程视图，但共用宿主机内核
节点层：专用节点归属             → 禁止租户混跑，收敛逃逸半径
```

授权是控制面最关键的一道边界——能改 API 资源的人，也能改掉别的策略。五层边界的能力与盲区对照如下：

| 边界机制 | 作用 | 代价 / 盲区 | 线上失效信号 |
| --- | --- | --- | --- |
| **namespace + RBAC** | 限制租户操作他人命名空间资源 | 管不到 CRD/StorageClass/Webhook；RBAC 只加不减，`ClusterRole` 可跨区 | 租户账号列出或修改集群级对象 |
| **NetworkPolicy** | 按 L3/L4 地址端口收窄被选中 Pod 流量 | 默认进出互通、不加密；无 CNI 插件实现仅为空声明 | 策略对象存在，跨租户连接仍放通 |
| **namespace 级 PVC** | 按命名空间划分租户卷申请 | PV 为集群级且生命周期独立，共用 StorageClass 需设回收策略 | 回收策略不当导致卷跨命名空间复用 |
| **容器沙箱** | 用 OS 虚拟化隔离进程与文件系统 | 共用宿主机内核，隔离弱于硬件虚拟机 | 未修补内核漏洞被利用逃逸至主机 |
| **专用节点归属** | 降吵闹租户（noisy tenant）干扰、限逃逸范围 | kubelet 与 API 服务仍共享，不挡横向移动 | 节点逃逸后借 kubelet 或 API 横向渗透 |

## 主网策略管不到 RDMA 与 SR-IOV 副网卡，高速网必须下沉隔离

训练任务的高速流量常走主容器网络接口（Container Network Interface，CNI）之外的附加网卡（装配链路见[Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/)）。

必须明确：**Kubernetes 标准 `NetworkPolicy` 只作用于主 CNI（`eth0`），不覆盖 Multus 附加的 RDMA/SR-IOV 副网卡**。

因此 AI 高速网的多租户隔离不能指望 `NetworkPolicy`，必须下沉到底层网络实现：InfiniBand 靠 PKey 分区隔离，RoCE 靠 VLAN 或 VRF 隔离，并与上层五条边界逐层核验。

## 现场三条只读命令，先查全局权限再核网络策略

核验控制面与主网边界，先跑三条只读命令：

```bash
kubectl auth can-i --list --as=<用户名> --all-namespaces
kubectl get clusterrolebindings
kubectl get networkpolicy -n <命名空间>
```

排查跨命名空间全局权限时应省略 `-n` 或加 `--all-namespaces`，并结合 `ClusterRoleBinding` 定位权限来源；若列表出现非预期的集群级动作，说明控制面边界有缺口。

看到 `NetworkPolicy` 对象并不代表它已生效：Pod 默认对进出方向均非隔离，只有被策略选中、方向相符，且底层网络插件真正实现了 `NetworkPolicy` 时，拦截才成立。

:::caution[三个最容易踩的多租户误判]
- **配了 `NetworkPolicy` 就能隔离训练高速网** → `NetworkPolicy` 只管主 CNI（`eth0`），完全不覆盖 Multus 附加的 RDMA/SR-IOV 副网卡，高速网必须靠 IB PKey 或 RoCE VLAN/VRF。
- **给租户建了 namespace 和 Role 就锁死了控制面** → CRD、StorageClass、Webhook 不归属 namespace，RBAC 只做加法无拒绝规则，一条误绑的 `ClusterRoleBinding` 就能击穿隔离。
- **按租户独占节点就不会发生跨租户渗透** → 专用节点能挡吵闹租户和收敛主机逃逸范围，但 kubelet 与 API 服务仍共享，逃逸者仍可借它们横向移动。
:::

**一句话复述。** 隔离的边界画在哪一层，机制就只到那一层；主网策略管不到 RDMA/SR-IOV 副网卡，跨层隔离必须逐层画边界、逐层验证。

**自检：两个租户已配好 `NetworkPolicy` 默认拒绝，为什么租户 A 的训练 Pod 仍可能经高速网访问租户 B 的 RDMA 网卡？**

<details>
<summary>核对思路</summary>

`NetworkPolicy` 只作用于主 CNI（`eth0`），不覆盖 Multus 附加的 RDMA/SR-IOV 副网卡。若底层高速网未配隔离（IB PKey 分区或 RoCE VLAN/VRF），副网卡仍会互通。

</details>

下一站：[附录：三条路线与术语速查](/explain/infra/appendix/)——按场景分流排障并速查高频术语。

**延伸阅读。**

- [Kubernetes Multi-tenancy](https://kubernetes.io/docs/concepts/security/multi-tenancy/) —— 官方文档，系统梳理控制面、数据面与节点级多租户隔离边界。
- [Kubernetes Network Policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/) —— 官方文档，说明 `NetworkPolicy` 的作用范围与 CNI 插件执行前提。
