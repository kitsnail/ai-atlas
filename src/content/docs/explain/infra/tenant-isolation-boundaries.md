---
title: 多租户隔离：边界画在哪一层，机制就只到那一层
description: Kubernetes 的租户隔离由几条各自画在一层上的边界组成，每条只挡住它所在层的事，跨层的隔离不会自动成立。
stage: seedling
sidebar:
  order: 7
---

共享集群里的租户隔离不是一个开关，而是若干条边界，每条画在一层上：控制面用命名空间（namespace）与基于角色的访问控制（RBAC）画边界，网络用网络策略（NetworkPolicy）画边界，存储用命名空间级的卷申请画边界，容器沙箱用操作系统的虚拟化画边界，节点隔离用节点归属画边界。每条机制只覆盖它钉住的那一层，边界之外的事它不管。所以读隔离方案时，先问边界画在哪一层，再问这一层挡得住什么。

**控制面这一层。**命名空间把成组的 API 资源圈进一个范围，RBAC 决定谁能改这些资源。它挡住的是租户直接操作别人命名空间里的资源。它挡不住的有几处：无法归入命名空间的资源，如自定义资源定义、存储类、Webhook，照不进这个范围；RBAC 的权限只做加法，没有拒绝规则；ClusterRole 不是命名空间资源，跨得出命名空间。能改 API 资源的人，也能改掉别的策略，所以授权是控制面最关键的一道边界。

```bash
kubectl auth can-i --list --as=<用户名> --all-namespaces
kubectl get clusterrolebindings
```

两条命令均只读。排查跨命名空间全局权限时应省略 `-n` 或加 `--all-namespaces`，并结合 `ClusterRoleBinding` 定位权限来源；若列表里出现非预期的集群级动作，说明控制面边界存在缺口。

**网络这一层。**网络策略钉在 IP 第 3、4 层的连接上，按地址与端口放行或收窄。Pod 默认对进出两个方向都是非隔离的，只有被策略选中且方向相符，才进入隔离。它挡住的是被选中的 Pod 之间不该有的连接。它挡不住的是默认状态下 Pod 之间互通、流量不加密；另外，网络策略本身只是一份声明，要由实现它的网络插件执行，没有执行者时它不生效。

```bash
kubectl get networkpolicy -n <命名空间>
```

这条命令只读。能看到策略对象，不代表它生效；生效与否要看所用网络插件是否实现了它。

**存储与沙箱这两层。**存储与容器沙箱两条边界画得更靠下。存储边界画在命名空间级的卷申请（PersistentVolumeClaim，PVC）上，把某块存储划出来给某个租户使用；卷本体（PersistentVolume）却是集群级资源，生命周期独立于命名空间，多个租户共用同一个存储类时，要额外设好回收策略，否则卷会被跨命名空间复用。沙箱边界画在操作系统的虚拟化上，容器共用一个内核，隔离弱于硬件虚拟机，未修补的内核漏洞可以用来逃逸到主机。

**节点归属这一层。**节点隔离把边界画在节点归属上，一组节点专供一个租户，禁止不同租户混跑。这样可以降低吵闹租户（noisy tenant）的干扰，也把逃逸之后能够到达的范围限制在本节点。它挡不住的是 kubelet 与 API 服务仍是共享的：即使租户负载分布在不同节点，逃逸者仍可借这两个共享服务横向移动。

训练任务的高速流量常走主容器网络接口（Container Network Interface，CNI）之外的附加网卡。必须明确：**Kubernetes 标准 `NetworkPolicy` 只作用于主 CNI（`eth0`），不覆盖 Multus 附加的 RDMA/SR-IOV 副网卡**。因此 AI 高速网的多租户隔离不能指望 `NetworkPolicy`，必须下沉到底层网络实现——InfiniBand 靠 PKey 分区，RoCE 靠 VLAN 或 VRF 隔离。隔离没有单点开关：控制面、网络、存储、沙箱、节点各盖一层，跨层隔离必须逐层画边界、逐层验证。

**一句话复述。** 隔离的边界画在哪一层，机制就只到那一层；主网策略管不到 RDMA/SR-IOV 副网卡，跨层隔离不会自动成立。

<figure class="atlas-figure">
  <img src="/diagrams/infra/tenant-isolation-boundaries.svg" alt="左侧五条边界按层叠放，右侧 Multus RDMA/SR-IOV 副网卡不受 NetworkPolicy 覆盖，需由底层网络隔离" />
  <figcaption>图 1　五条边界各画在哪一层，以及高速副网卡为什么必须靠底层网络隔离。</figcaption>
</figure>

**延伸阅读。**

- [Kubernetes Multi-tenancy](https://kubernetes.io/docs/concepts/security/multi-tenancy/)：官方文档，系统梳理控制面、数据面与节点级多租户隔离边界。
- [Kubernetes Network Policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/)：官方文档，说明 `NetworkPolicy` 的作用范围与 CNI 插件执行前提。
