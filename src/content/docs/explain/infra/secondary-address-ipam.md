---
title: 附加网卡的地址从哪来：谁发、从哪段发、重建后还是不是原来那个
description: 附加网卡的 IP 由 CNI 插件链里的 IPAM 插件发出；static、host-local、whereabouts 与 dhcp 决定了账本边界、防重名能力与重建后的走向。
stage: seedling
sidebar:
  order: 11
---

**先说主线。** 一块附加网卡建好之后，它的 IP 由 IP 地址管理（IP Address Management，IPAM）插件发出。这件事绕不开三个问题：地址由谁记账、能否跨节点共享同一子网池、Pod 重建后还是不是原来那个。答案落在四种常见 IPAM 形态上：静态写死（`static`）、节点本地账本（`host-local`）、集群共享账本（`whereabouts`）和外部租约（`dhcp`）。

先把位置摆对。Pod 的第二块网卡由[网络附加定义](/explain/infra/multus-and-network-attachment-definition/)（NetworkAttachmentDefinition，NAD）描述，Multus 按 NAD 调用容器网络接口（Container Network Interface，CNI）插件链。链上的主插件负责建接口，再调用配置里指定的 IPAM 插件，由它决定接口的 IP、子网、网关和路由并返回结果。因此地址发放发生在容器创建时，而非 Pod 调度时；IPAM 插件只管按账本发地址，本身不关心 Pod 属于哪个业务。

四种形态的根本差别，在于**账本放在哪**。`static` 无状态，直接把 NAD 或 Pod 注解里写死的地址原样返回，不做任何查重；两个 Pod 复用同一份静态地址配置会直接发生 IP 冲突。`host-local` 把已分配地址记在节点本地文件并用文件锁记账，按范围分配，单节点内不会重名，但各节点互不知情——跨节点无法共享同一子网池，除非运维按节点预先切块。多节点集群常用 `whereabouts`：它把地址池存成 Kubernetes CRD（`IPPool`），借 API Server 分布式锁在全集群协调分配，同一子网池可直接跨节点共享且避免重名。`dhcp` 则把决定权交给外部 DHCP 服务器，节点上需常驻 `dhcp` daemon 负责为存活容器定期续租。

<figure class="atlas-figure">
  <img src="/diagrams/infra/secondary-address-ipam.svg" alt="对比 host-local 节点本地账本、whereabouts 集群共享 CRD 账本与 dhcp 外部租约的分配边界和重名或残留风险" />
  <figcaption>图 1　IPAM 的账本边界决定了能否跨节点共享地址池，以及重名与残留风险落在哪。</figcaption>
</figure>

风险也随账本边界变化。`host-local` 跨节点共用同一网段会导致不同节点发出重复 IP；`whereabouts` 解决了跨节点冲突，但若节点异常宕机或 CNI `DEL` 未执行，CRD 里可能留下孤儿租约，需要靠其内置的过期清理（reconciler）回收；`dhcp` 一旦节点上的续租 daemon 退出，租约到期后地址会被服务器收回。

再看重建后地址是否不变。`static` 每次读取同一配置，地址固定但需要人工避免重复；`host-local` 与 `whereabouts` 在 Pod 删除时释放地址，重建后通常重新分配，不保证拿到原 IP；`dhcp` 取决于外部服务器的租约策略。若业务（如 StatefulSet）要求重建后严格固定 IP，需使用支持按 Pod 身份持久保留地址的集群级 IPAM（如 Spiderpool 等），并在 underlay 网络中配合 ARP/NDP 冲突检测防止与集群外主机撞地址。

核对 Pod 实际拿到的附加网卡地址，读取 Multus 写入的 `network-status` 注解即可：

```bash
kubectl get pod <pod 名> -n <命名空间> -o jsonpath='{.metadata.annotations.k8s\.v1\.cni\.cncf\.io/network-status}'
```

输出为 JSON 数组，每张网卡对应一项，包含接口名与 `ips` 字段；对照 NAD 的 `ipam` 配置，即可确认地址来源是否符合预期。

**一句话复述。** IPAM 决定谁记账：`static` 写死无查重，`host-local` 守单节点，`whereabouts` 靠 CRD 管全集群，`dhcp` 靠外部服务器与续租 daemon。

**延伸阅读。** [CNI IPAM Plugins](https://www.cni.dev/plugins/current/ipam/) · [Whereabouts CNI IPAM](https://github.com/k8snetworkplumbingwg/whereabouts)
