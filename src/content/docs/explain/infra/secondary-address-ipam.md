---
title: 附加网卡的地址从哪来：谁发、从哪段发、重建后还是不是原来那个
description: 附加网卡的 IP 由 CNI 插件链里的 IPAM 插件发出；static、host-local、whereabouts 与 dhcp 决定了账本边界、防重名能力与重建后的走向。
stage: budding
sidebar:
  order: 11
---

:::note[核心结论]
附加网卡的 IP 在容器创建时由 **IPAM 插件**发出。四种常见形态的本质差别在**账本放哪**：`static` 无账本、`host-local` 守单节点、`whereabouts` 靠 CRD 管全集群、`dhcp` 交外部租约。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/secondary-address-ipam.svg" alt="对比 host-local 节点本地账本、whereabouts 集群共享 CRD 账本与 dhcp 外部租约的分配边界和重名或残留风险" />
  <figcaption>图 1　IPAM 的账本边界决定了能否跨节点共享地址池，以及重名与残留风险落在哪。</figcaption>
</figure>

## 地址在容器创建时由 IPAM 发出，不是调度时分配

Pod 的第二块网卡由[网络附加定义](/explain/infra/multus-and-network-attachment-definition/)（NetworkAttachmentDefinition，NAD）描述。Multus 按 NAD 拉起容器网络接口（Container Network Interface，CNI）插件链，地址发放发生在链尾：

```text
NAD (spec.config)
  → Multus 委派
  → CNI 主插件（创建网卡接口）
  → IPAM 插件（按账本发出 IP / 子网 / 网关 / 路由并返回）
```

因此地址不是在 Pod 调度阶段预留的，而是在节点创建容器沙箱时实时发放；IPAM 插件只管按账本记账发地址，本身不感知 Pod 属于哪项业务。

## 四种 IPAM 的核心差别在账本边界与重建走向

账本放在哪，直接决定能否跨节点共享同一子网池、重名与残留风险落在哪，以及 Pod 重建后能不能拿回原 IP：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **`static`** | 原样返回 NAD 或注解写死的 IP，重建固定 | 无状态不查重，完全靠人工避冲突 | 两个 Pod 复用同配置导致 IP 冲突 |
| **`host-local`** | 节点本地文件 + 文件锁记账，单节点防重名 | 各节点互不知情，跨节点共用网段会撞 IP；重建不保原 IP | 不同节点发出重复 IP，通信时断时通 |
| **`whereabouts`** | 地址池存 `IPPool` CRD，API Server 分布式锁全集群防重 | 异常宕机或漏 `DEL` 会留孤儿租约，靠 reconciler 回收；重建不保原 IP | 地址池看似耗尽，CRD 残留失联 Pod 租约 |
| **`dhcp`** | 外部 DHCP 服务器发租约，重建看外部策略 | 节点须常驻 `dhcp` daemon 为存活容器定期续租 | `dhcp` daemon 退出后租约到期，IP 被收回 |

若业务（如 StatefulSet）要求 Pod 重建后严格固定 IP，需改用支持按 Pod 身份持久保留地址的集群级 IPAM（如 Spiderpool 等），并在 underlay 网络配合 ARP/NDP 冲突检测，防止与集群外主机撞地址。

## 现场查 network-status 注解，对照 NAD 确认地址来源

核对 Pod 实际拿到的附加网卡地址，直接读取 Multus 写入 Pod 的只读 `network-status` 注解：

```bash
kubectl get pod <pod 名> -n <命名空间> -o jsonpath='{.metadata.annotations.k8s\.v1\.cni\.cncf\.io/network-status}'
```

输出为 JSON 数组，每张网卡占一项，包含接口名与 `ips` 字段。把返回地址与对应 NAD 的 `ipam` 网段配置比对，即可确认地址来源是否符合预期。

:::caution[三个最容易踩的地址管理误判]
- **多节点集群用 `host-local` 配同一网段省事** → `host-local` 账本只在单节点本地，跨节点互不知情，未按节点预先切块就会在不同节点发出重复 IP。
- **用了 `whereabouts` 就不会发生地址泄漏** → 节点异常宕机或 CNI `DEL` 未执行时，`IPPool` CRD 里仍可能留下孤儿租约，必须依赖内置 reconciler 过期清理。
- **以为 `host-local` 和 `whereabouts` 重建后能保留原 IP** → 两者都在 Pod 删除时释放地址，重建通常重新分配；固定 IP 需用支持按身份持久保留的集群级 IPAM。
:::

**一句话复述。** IPAM 决定谁记账：`static` 写死无查重，`host-local` 守单节点，`whereabouts` 靠 CRD 管全集群，`dhcp` 靠外部服务器与续租 daemon。

**自检：多节点集群共用同一副网卡子网，既不能人工按节点切块，又不能靠外部 DHCP 服务器，应选哪种 IPAM？节点异常掉电后它有什么残留风险？**

<details>
<summary>核对思路</summary>

应选 `whereabouts`，它通过 `IPPool` CRD 与 API Server 分布式锁在全集群协调防重。节点异常掉电若导致 CNI `DEL` 未执行，CRD 中会残留孤儿租约，需要靠内置过期清理（reconciler）回收。

</details>

下一站：[多网卡 Pod 的回包为什么可能走错](/explain/infra/pod-egress-routing/)——副网卡拿到正确地址后，看策略路由与 `rp_filter` 如何决定回包从哪块网卡出去。

**延伸阅读。**

- [CNI IPAM Plugins](https://www.cni.dev/plugins/current/ipam/) —— `static`、`host-local` 与 `dhcp` 官方插件规范与配置项。
- [Whereabouts CNI IPAM](https://github.com/k8snetworkplumbingwg/whereabouts) —— 基于 `IPPool` CRD 的集群级地址分配与 reconciler 清理机制。
