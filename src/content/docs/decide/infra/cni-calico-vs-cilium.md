---
title: Calico 与 Cilium 的选择
description: 新建 kubespray 集群在 Calico、Cilium 与 Flannel/Canal 间选 CNI 的需求、硬约束、评估维度、结论与重新评估条件。
status: decided
verdict: "选用 Cilium"
decidedAt: 2026-12-05
---

## 需求

本决策针对新建的 K8s 集群，由 kubespray 部署，在 Calico、Cilium、Flannel/Canal 三者之中选择一个作为默认 CNI。决策时机按用户要求放在新建集群时，依据实际环境、用户需求与业务需求确定（R8）。

**背景现状。** 仓库中的现有配置显示，默认 CNI 为 Cilium，chart 钉死在 1.20.2，kubeProxyReplacement 为 false，Service 仍由 kube-proxy 承担，IPAM 为 cluster-pool，Pod CIDR 为 172.24.0.0/13（C3、C5、C6）；备选 CNI 为 Calico，Tigera operator chart 为 v3.31.7，数据面为 nftables、BGP 关闭、封装为 VXLAN（C11、C12）。kubespray 版本为 2.32.0，kube_network_plugin 为 cni，即 kubespray 不安装 CNI，由 Cilium 自行部署（C17、C19）。这些是配置层的事实，运行态未在仓库中取证（C63）。

**规模与维护（R1、R4）。** 单集群节点数在 10 至 1000 之间（R1）。用户维护约 100 套 K8s 集群，环境需求多样，主要由最终用户和业务场景决定（R4）。因此，统一维护成本和配置变体数量都要计入评估。

**部署与内核基线（R2、R3）。** K8s 以 kubespray 部署，节点内核为 Ubuntu 22.04 至 24.04 所带内核（R2）。团队对 eBPF 的熟悉程度一般（R3）。仓库内关于 OS 基线的说法互相矛盾（文档称 Ubuntu 24.04 / 内核 6.8，kubespray 升级说明称部署基线为 Ubuntu 22.04，C34、C35），本文不将其作为事实使用，评估以 R2 的 22.04 至 24.04 范围为准。

**硬约束（场景开关）。** 用户已确认下列四项场景开关都会出现，因此均作为生效的硬约束：候选必须满足该开关下的全部所选项，否则不进入候选集（R5）。

- H1 对接物理网络 BGP / underlay 路由。
- H2 多网卡 / SR-IOV / Multus 共存。
- H3a L7 网络策略；H3b 透明加密（WireGuard 或 IPsec）。
- H4a 固定出口 IP；H4b 双栈 IPv6；H4c 多集群互联。

**软偏好（字典序）。** 软偏好按重要性由高到低排列：① 运维简单，② 可观测性，③ 性能，④ 社区活跃度（R6）。本文按字典序理解，即先比较 ①，① 相同或无法区分时再比较 ②，依此类推。用户确认按字典序比较。

**候选范围（R7）。** 候选为 Calico、Cilium、Flannel（或 Canal）三者，Flannel/Canal 作为「够用即可」的基线。Calico 的 eBPF 数据面是 Calico 的配置变体，不作为独立候选。候选 Calico 指 OSS 版（kubespray 安装的即为 OSS）；Calico Enterprise 与 Calico Cloud 不在评估范围。

## 候选

- **Calico（OSS）**：Tigera 维护的网络与策略方案，Apache-2.0 许可。OSS 版支持 VXLAN、IPIP 与 BGP 直接对接 L3 ToR 路由器，也支持双栈；L7 策略通过 Istio 与 Dikastes 实施，WireGuard 可选（CAL-D9-1、CAL-D9-2、CAL-D11-1、CAL-D11-5）。OSS 版不含 Egress 网关与 Cluster Mesh，这两项仅见于 Enterprise 与 Cloud 版（CAL-D12-1、CAL-D12-7）。
- **Calico-eBPF（Calico 的配置变体）**：不是独立候选。它把数据面切换为 eBPF，并替换 kube-proxy，要求内核 5.10 以上（CAL-D6-3），启用后需要按 Calico 文档处理 kube-proxy 替换（CAL-D1-5）。本文仅在 Calico 维度下评估它的代价。
- **Cilium**：基于 eBPF 的 CNI，内置 Hubble 观测，提供 Egress Gateway、双栈、Cluster Mesh 与 WireGuard / IPsec 加密（CIL-D2-1、CIL-D12-1、CIL-D12-4、CIL-D11-4、CIL-D12-9）。Cilium 已于 2023 年 10 月毕业为 CNCF Graduated 项目（CIL-D4-6）。它的 BGP Control Plane 只向外通告路由，不编程数据面（CIL-D9-1）。
- **Flannel / Canal**：Flannel 只负责网络，默认 VXLAN（FLN-D8-1）。Flannel 自身不含 L7 策略，证据缺（D11a 记为缺证据）；Canal 侧的 application layer policy 为可选启用（CNL-D11-2，△）。Flannel 的官方后端清单未列 BGP（FLN-D9-1，缺席证据）；Canal 是 Flannel 网络加 Calico 策略的组合，manifest 中 BGP 显式关闭（CNL-D1-1、CNL-D9-1，✗）。它们是「够用即可」的基线，不是性能或可观测性的候选。

## 评估维度

评估方法是先用硬约束淘汰候选，再按软偏好字典序比较剩下的候选。四项场景开关均已确认出现，硬约束均生效；单元格中「缺证据」表示该格没有 ✓ 或 △ 级的事实支持。维度与需求对应关系如下：D1 至 D4 分别对应软偏好 ① 至 ④，D5 对应 R1，D6 对应 R2，D7 对应 R3，D8 对应 R4 与 R5，D9 至 D12 分别对应 H1、H2、H3、H4。

| 维度 | Calico | Cilium | Flannel/Canal |
| --- | --- | --- | --- |
| D1 运维复杂度（R6①、R4） | 默认 VXLAN，eBPF 与 WireGuard 默认关（CAL-D1-2）；3.33 升级须单独保持 Typha（CAL-D1-3） | 升级前须做 pre-flight 检查（CIL-D1-3）；kubespray 启用 WireGuard 仅需 2 个变量（CIL-D1-5） | 默认 vxlan（FLN-D8-1）；Canal 须手工设置 Pod CIDR 标志（CNL-D1-2） |
| D2 可观测性（R6②） | OSS 自带 flow logs 与 Whisker，3.30 起默认安装（CAL-D2-1）；Felix 指标可导出（CAL-D2-2） | Hubble 节点级 API，经 Relay 得集群级视图（CIL-D2-1）；L7 可见性需开启 L7 proxy（CIL-D2-2） | Flannel 缺证据；Canal 的 Felix 指标默认关闭（CNL-D2-1） |
| D3 数据面性能（R6③、R1） | OSS 无数字；eBPF 仅有 2020 年厂商自测的定性表述（CAL-D3-1、CAL-D3-3，△）；10–1000 节点缺证据 | 1000 节点厂商测试，agent 平均 CPU 0.15%，内核 5.4（CIL-D3-3，△）；第三方 3 节点 TCP 2.28 Gbps 对 Calico 377 Mbps（CIL-D3-4，△）；中间规模缺证据 | host-gw 仅有定性表述（FLN-D3-1，△）；无数字 |
| D4 社区活跃度（R6④） | 窗口内 14 个稳定版（CAL-D4-1）；由 Tigera 维护（CAL-D4-4）；CNCF 项目页未列出（CAL-D4-5） | 窗口内稳定版 41 次（CIL-D4-1）；issue 创建 1100、关闭 1163（CIL-D4-4）；CNCF Graduated（CIL-D4-6）；48 名 committer 中 40 名属 Isovalent（CIL-D4-8） | 窗口内 12 个 tag（FLN-D4-1）；293 条提交中 dependabot 占 158 条（FLN-D4-3）；CNCF 结论依据不完整（FLN-D4-5，△） |
| D5 规模适应性（R1） | 全互联 BGP 适于约 100 节点，更大规模需 route reflector（CAL-D5-2）；建议启用 Typha（CAL-D5-1）；10–1000 参数表缺证据 | 大集群建议 kvstore 身份管理（CIL-D5-1）；默认身份上限 16k 可调（CIL-D5-2）；Cluster Mesh 下身份上限 65535（CIL-D5-3）；报告适用于 CRD 模式 200 节点以上（CIL-D5-4） | 官方称可扩展到大量主机，无上限数字（FLN-D5-1，△）；/16 配 /24 子网约 256 个节点子网（FLN-D5-3，△推算） |
| D6 部署与内核兼容（R2） | 内核 5.10 以上（CAL-D6-1）；kubespray 支持 22.04、24.04（CAL-D6-7）；eBPF 启用页与安装页对 22.04 的表述不一（CAL-D6-4、CAL-D6-5）；22.04 逐项测试缺证据 | 建议内核 5.10 以上（CIL-D6-1）；kubespray 支持 22.04、24.04（CIL-D6-9）；22.04 GA 的 5.15 低于部分高级特性的最低内核，22.04 HWE 6.8 满足（CIL-D6-8，△推导） | WireGuard 后端要求内核 5.6 以上（FLN-D6-1）；22.04 GA 内核 5.15 满足（FLN-D6-5）；Canal 内核要求缺证据 |
| D7 团队技能依赖（R3、R6①） | eBPF 模式依赖 tc 与 XDP 钩子（CAL-D7-1）；官方给出 eBPF 排障入口（CAL-D7-2）；默认模式不依赖 eBPF（CAL-D1-2） | 数据面依赖内核 BPF，须开启对应内核配置项（CIL-D7-2）；DaemonSet 启动开销随节点增长（CIL-D7-1）；日常排障用 cilium-dbg status（CIL-D7-4） | VXLAN 与 WireGuard 均为内核内实现（FLN-D7-1、FLN-D7-2）；「无 eBPF 依赖」缺证据 |
| D8 场景配置变体（R4、R5） | 封装与模式开关多，含 IPIP、VXLAN、BGP、WireGuard、eBPF、VPP、IPsec（仅 VPP）（CAL-D8-1）；变体总数缺证据 | 加密为单选 ipsec 或 wireguard（CIL-D8-1）；Egress Gateway 需 BPF masquerading 与 kube-proxy 替换（CIL-D8-3）；链式部署需额外设置（CIL-D8-5）；变体总数缺证据 | Flannel 后端可选 vxlan、host-gw、wireguard（FLN-D8-1）；网络策略经 netpol.enabled 开启（FLN-D8-2）；Canal 变体数缺证据 |
| D9 BGP / underlay（H1） | 可直接对接 L3 ToR 路由器（CAL-D9-1）；OSS 列有 direct infrastructure peering（CAL-D9-2）；kubespray 支持 peers 变量（CAL-D9-4） | 满足用户所需的通告式对接（CIL-D9-1；用户已确认接受该方式）：向物理网络通告 Pod/Service 路由，但不编程数据面；新 BGP v2 API 自 1.16 起（CIL-D9-3）；BIRD 路线标为 deprecated（CIL-D9-4） | 不满足：flannel 官方后端清单无 BGP（FLN-D9-1，缺席证据，非显式否定）；Canal 显式关闭 BGP（CNL-D9-1，✗，否定证据） |
| D10 多网卡 / SR-IOV / Multus（H2，缺一手证据，无测试环境） | Multus 多网络的正面证据来自 Enterprise（CAL-D10-2）；OSS 表格为 △（CAL-D10-3）；SR-IOV 缺证据；kubespray 可开启 Multus 元插件（CAL-D10-1） | Cilium 无官方 Multus 页面，缺证据（CIL-D10-1）；native multi-homing 提案仍为 open（CIL-D10-2）；SR-IOV 驱动仅见于 main 分支（CIL-D10-3），另一 SR-IOV PR 已关闭未合并（CIL-D10-4） | 多网卡选择可用 --iface 指定（FLN-D10-1）；Multus 与 SR-IOV 缺证据 |
| D11a L7 策略（H3a） | 经 Istio 与 Dikastes 实施，需 Istio 1.22 以上（CAL-D11-1、CAL-D11-2）；与产品对比页的归属冲突（CAL-D11-3，见来源说明） | 流量经节点本地 Envoy 代理（CIL-D11-1）；Host Policies 中仅 DNS 支持 L7 规则（CIL-D11-2） | Flannel 缺证据；Canal 的 application layer policy 为可选启用（CNL-D11-2，△） |
| D11b 透明加密（H3b） | WireGuard 支持 IPv4 与 IPv6 开关（CAL-D11-5）；IPsec 仅在 VPP 数据面下提供（CAL-D11-8） | WireGuard 为内核态实现（CIL-D11-4），但 22.04 GA 5.15 上的模块可用性未取证（CIL-D6-14，？），故为有条件满足，未验证前不计为已满足；不支持 mixed mode（CIL-D11-5）；IPsec 不支持超过 65535 节点的集群（CIL-D11-6）；strict ingress 需要 WireGuard（CIL-D11-7） | Flannel WireGuard 后端（FLN-D11-2）；IPsec 为实验性（FLN-D11-3，△）；Canal 侧缺证据 |
| D12a 固定出口 IP（H4a） | 不满足（OSS）：OSS 无 Egress 网关，该功能仅见于 Enterprise（CAL-D12-1、CAL-D12-2）；OSS 出口 SNAT 路径缺证据（CAL-D12-3，△） | 路由全部 IPv4 与 IPv6 出口流量经指定网关节点（CIL-D12-1）；需 BPF masquerading 与 kube-proxy 替换同时开启（CIL-D8-3）；与 Cluster Mesh 不兼容（CIL-D8-4） | 缺证据 |
| D12b 双栈 IPv6（H4b） | OSS 支持双栈与纯 IPv6（CAL-D12-4）；IPIP 不支持，仅 VXLAN（CAL-D12-6） | enable-ipv6 配置项可开启（CIL-D12-4）；IPv6 BPF masquerading 为 beta，IPv4 为 production-ready（CIL-D12-6） | 仅 vxlan、wireguard、host-gw（Linux）后端支持双栈（FLN-D12b-1）；Canal 侧缺证据 |
| D12c 多集群互联（H4c） | 不满足（OSS 口径）：OSS 无 Cluster mesh，仅见于 Enterprise 与 Cloud（CAL-D12-7） | 默认最多 255 个集群，可调至 511，代价是本地身份数减少（CIL-D12-9）；所有连接集群构成单一信任域（CIL-D12-12）；WireGuard 下不支持 mixed mode（CIL-D12-11） | 缺证据 |

表中 △ 格包括：Calico 2020 年的厂商自测数据（CAL-D3-1、CAL-D3-3）与 Cilium 的厂商 1000 节点测试（CIL-D3-3）、第三方 3 节点对比（CIL-D3-4）、Flannel 的 CNCF 结论（FLN-D4-5）、Cilium 对 22.04 GA 的推导（CIL-D6-8）、Flannel 的节点子网推算（FLN-D5-3）、Calico OSS 出口 SNAT（CAL-D12-3）、Canal 可选 L7 策略（CNL-D11-2）与 Flannel IPsec（FLN-D11-3）。H2 缺一手证据，且无测试环境可验证；按用户裁决不作淘汰依据，也不作满足依据。Calico OSS 与 Cilium 的 Multus 与 SR-IOV 均缺官方一手证据。表中「缺证据」格对应的是 ？ 或仅有缺席证据的条目，例如 Flannel 的可观测性（FLN-D2-1）、Calico 与 Cilium 在 10 至 1000 节点之间的中间规模数据、三者在 22.04 GA 上的逐特性结论（CAL-D6-9）、Flannel 与 Canal 的 Multus 和 SR-IOV。这些格不计为事实，也不据此淘汰候选。

## 结论

选用 Cilium。H4a 与 H4c 不会出现在同一集群，三个候选在这一组合上的缺口不构成约束；Cilium 是唯一满足其余已确认硬约束的候选。Cilium 官方文档写明 Egress Gateway 与 Cluster Mesh 不兼容（CIL-D8-4），但用户已确认二者不会同集群出现，故不构成本决策的约束。Cilium 只向外通告 Pod 网络与 Service 路由，不编程数据面（CIL-D9-1）；用户已确认接受该通告式对接方式（决策依据，非证据结论）。

**推导。** 硬约束已确认生效，淘汰结果如下。Flannel/Canal 在 H1 被淘汰：Canal 显式关闭 BGP（D9，CNL-D9-1，✗，否定证据）；Flannel 单独只有官方后端清单不含 BGP 的缺席证据（FLN-D9-1），不作为显式否定。Calico OSS 在 H4a 与 H4c 被淘汰：OSS 无 Egress 网关与 Cluster Mesh，这两项仅见于 Enterprise 与 Cloud（D12a、D12c，CAL-D12-1、CAL-D12-7）。Cilium 在 H1 上的能力是向外通告 Pod 网络与 Service 路由，不编程数据面，与 Calico 自编程数据面的方式不同（D9，CIL-D9-1、CAL-D9-1）。这一差异的运维含义（推论）是：H1 的落地依赖 Cilium 通告的路由信息，而非 CNI 自身对底层路由表的编程；用户已确认接受该方式。H2（多网卡 / SR-IOV / Multus）三方均缺一手证据且无测试环境可验证（D10），按用户裁决不作为淘汰依据。H3b 上 Calico 有正面一手证据（D11b，CAL-D11-5）；Cilium 为有条件满足（WireGuard 为内核态实现，CIL-D11-4，但 22.04 GA 上的模块可用性未取证，CIL-D6-14，？）；Flannel 有 WireGuard 后端证据（FLN-D11-2，✓），但其 IPsec 为实验性（FLN-D11-3，△）；Canal 侧缺证据；H4b 中 Flannel、Calico、Cilium 有正面证据，Canal 侧缺证据（D12b）。

淘汰后，软偏好按字典序说明剩余候选的相对位置，不再单独决定结论。① 运维简单：本文无法从证据中分出严格的先后，Flannel/Canal 与 Calico 默认模式的配置面较小（D1、D8），Cilium 的运维面较大（D1、D7），但证据中缺少 100 套集群的重复成本，证据不足以分出胜负，故不构成区分。② 可观测性：Cilium 的 Hubble 有一手的 API、Relay 与 L7 可见性证据（D2），但其在 22.04 GA 5.15 上的功能可用性未取证（CIL-D2-7，？），因此 Cilium 对 Calico 的领先仅为相对领先，未被证实；Calico OSS 有 flow logs 与 Felix 指标，但应用层观测、动态抓包与 HTTP 日志仅在产品对比页的 Enterprise / Cloud 列中勾选（D2，CAL-D2-3，✓表格解析）；Flannel 缺证据。在 ① 持平的前提下，② 使 Cilium 领先 Calico。③ 性能：Cilium 是唯一有大规模厂商数据的候选（D3），但数据版本较旧，属 △ 级。④ 社区：Cilium 为 CNCF Graduated，窗口内稳定版发版 41 次，issue 创建与关闭量有完整数据（CIL-D4-4）；Calico 仅有最近 1000 条的样本（CAL-D4-6，不完整），不能据此比较 issue 处理效率（D4）。综上，① 无法分出胜负后，Cilium 在 ② 与 ④ 上领先；③ 仅 Cilium 有大规模数据，但属 △ 级。结论由硬约束决定。

**被放弃候选更好的地方。** Calico 的运维面更小：默认 VXLAN，eBPF 与 WireGuard 默认关闭（D1），数据面默认不依赖 eBPF，对 R3 团队更友好（D7）；BGP 可直接对接 L3 ToR 路由器，而 Cilium 只通告路由（D9）。Flannel/Canal 组件最少，数据面为内核内 VXLAN 与 WireGuard（D7），是三者中对 R3 最友好的一个。若 Calico 换成 Enterprise，或 H4a / H4c 不在需求内，结论会回到软偏好比较（这是范围假设，不是建议）。

**风险与代价。** Cilium 的升级前须做 pre-flight 检查（CIL-D1-3）；社区方面，MAINTAINERS.md 列出的 48 名 committer 中 40 名属 Isovalent（CIL-D4-8，✓），维护者集中度较高；团队 eBPF 熟悉程度一般（R3），排障需补充相关知识，工时证据缺失（D7）。R2 的 22.04 GA 内核 5.15 低于部分高级特性的最低内核（IPv6 BIG TCP 5.19、IPv4 BIG TCP 6.3、netkit 6.8），只有 HWE 6.8 满足表中列出的全部最低内核，这一结论为推导（CIL-D6-8，△），需要在试点中验证。H4a 与 H4b 同时出现在同一集群时，IPv6 BPF masquerading 仍为 beta（CIL-D12-6，✓），该组合的生产可用性不能视为已证实。H2 缺一手证据，且无测试环境可验证：Multus / SR-IOV 与主 CNI 的共存未经验证，首个出现该需求的集群需单独评估。

**22.04 GA 证据缺口。** Hubble 在 22.04 GA 5.15 上的功能可用性未取到（CIL-D2-7，？），WireGuard 内核模块在 22.04 GA 上的可用性也未取到（CIL-D6-14，？）。二者分别影响 D2 与 D11b 在 R2 基线下的判定：Hubble 的可观测性优势与 WireGuard 的透明加密满足均未验证，不计为已满足。

**H4a 配置前提。** 要满足 H4a（固定出口 IP），需 BPF masquerading 与 kube-proxy 替换同时开启（CIL-D8-3），而仓库现状为 kubeProxyReplacement=false（C5）。因此现有 Cilium 配置须从 kube-proxy 模式改为替换 kube-proxy，这是配置变更，不是零成本，需在试点中验证。

Cilium 的 1000 节点数据来自 Kubernetes 1.18 与内核 5.4（CIL-D3-3），不能直接代表当前版本。

**迁移成本。** 本决策在新建集群时做，不涉及在已有集群中途更换。仓库现状为 Cilium（C1 △、C3 ✓），选择 Cilium 与现状的 CNI 一致，但配置上并非零成本：若要满足 H4a，须把 kube-proxy 替换由 false 改为开启（见风险与代价，CIL-D8-3、C5）。若未来改选 Calico，仓库中的卸载记录显示须先删除 APIServer 与 Installation CR 再卸载，且 cni.uninstall 默认关闭，需手工清理残留（C57、C58，△），这是切换的已知代价。

## 何时应当重新评估

- 出现需要 Multus / SR-IOV 与主 CNI 共存的集群，或获得可验证的测试环境：届时需重新判定 H2，结论可能改变。
- 现网 ToR 无法与 Cilium 的通告式路由完成对接。
- 需求中出现必须由 CNI 自身编程 underlay 路由的场景，Cilium 只通告路由的差异会改变 H1 的判定。
- Calico 以 OSS 之外的形式（Enterprise 或 Cloud）进入候选，Egress 网关与 Cluster Mesh 的淘汰理由随之失效。
- Cilium 或 Calico 发布主版本升级并引入破坏性变更（以官方 releases 与 upgrade notes 为准）。
- 试点集群在 Ubuntu 22.04 GA（内核 5.15）上验证失败，即 Cilium 所用特性在 GA 内核上不可用，且无法升级到 HWE 6.8。
- 10 至 1000 节点之间的中间规模出现可复现的 Cilium 与 Calico 吞吐或 CPU 对比数据，结果与 CIL-D3-3、CIL-D3-4 的趋势相反。
- 节点数超过 1000 的集群被确认存在，或 Cluster Mesh 所需的 255 个集群上限被业务超出。

本文以 /tmp/atlas-cni-choice/ 下的材料为依据：requirements.md（需求与维度，输入 1 至 5）、evidence-B1-calico.md、evidence-B2-cilium.md、evidence-B3-flannel-canal.md（候选取证）、evidence-C-current-state.md（仓库现状，只读；现状事实来自用户授权只读调研的 scclabs-k8s-in-action 仓库，未在运行态验证）、counter-arguments.md（反方论证）与 spotcheck.md（抽查降级）。正文事实只取 ✓ 与 △ 级条目；抽查降级的 CNL-D11-3、FLN-D11-3、FLN-D9-2 按降级后等级使用，CAL-D12-3 的「并非出口源地址方案」为推论，未作为事实使用。评估窗口为 2025-12-05 至 2026-12-05，证据抓取日期多为 2026-12-04 至 2026-12-05。来源冲突一条：OSS 文档的 Istio/Dikastes 页称 Calico OSS 可实施 L7（HTTP）策略（CAL-D11-1、CAL-D11-2，✓），而产品对比页将「Application layer policy」列为 Enterprise / Cloud 独有（CAL-D11-3，✓取值）；本文 D11a 的 Calico 格以 OSS 文档为准，并保留该冲突。

仍为 ？ 的条目包括：是否存在超过 1000 节点的集群、「够用即可」的标准、D3 与 D4 的目标指标、Ubuntu 22.04 与 24.04 的具体内核版本与 kubespray 版本是否固定、R3 「一般」的量化标准。H2 无测试环境，未验证：Calico OSS 与 Cilium 在 Multus 与 SR-IOV 下缺一手证据。另有 Canal 侧的内核与双栈证据仍缺。仓库内的 OS 基线（C34 与 C35）、KPR 说法（C31）与节点数（C33）存在矛盾，未作为事实使用。

本文已于 2026-12-05 拍板，`status: decided`，结论为选用 Cilium。决策依据包括用户对 H4a 与 H4c 不在同一集群的确认、对 H1 通告式对接的接受；H2 无测试环境，未验证。
