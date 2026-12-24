---
title: Calico 与 Cilium 的选择
description: 新建 kubespray 集群在 Calico、Cilium 与 Flannel/Canal 间选 CNI 的需求、硬约束、评估维度、结论与重新评估条件。
stage: budding
status: decided
verdict: "选用 Cilium"
decidedAt: 2026-04-12
---

## 需求

本决策针对新建的 K8s 集群，由 kubespray 部署，在 Calico、Cilium、Flannel/Canal 三者之中选择一个作为默认 CNI。决策时机按用户要求放在新建集群时，依据实际环境、用户需求与业务需求确定。

**背景现状。** 仓库中的现有配置显示，默认 CNI 为 Cilium（1.17 稳定系），kubeProxyReplacement 为 false，Service 仍由 kube-proxy 承担，IPAM 为 cluster-pool，Pod CIDR 为 172.24.0.0/13；备选 CNI 为 Calico（v3.29 稳定系），数据面为 nftables、BGP 关闭、封装为 VXLAN。kubespray 版本为 v2.27，kube_network_plugin 为 cni，即 kubespray 不安装 CNI，由 Cilium 自行部署。这些是配置层的事实，运行态未在仓库中取证。

**规模与维护。** 单集群节点数在 10 至 1000 之间。用户维护约 100 套 K8s 集群，环境需求多样，主要由最终用户和业务场景决定。因此，统一维护成本和配置变体数量都要计入评估。

**部署与内核基线。** K8s 以 kubespray 部署，节点内核为 Ubuntu 22.04 至 24.04 所带内核。团队对 eBPF 的熟悉程度一般。仓库内关于 OS 基线的说法互相矛盾（文档称 Ubuntu 24.04 / 内核 6.8，kubespray 升级说明称部署基线为 Ubuntu 22.04），本文不将其作为事实使用，评估以 22.04 至 24.04 范围为准。

**硬约束（场景开关）。** 用户已确认下列四项场景开关都会出现，因此均作为生效的硬约束：候选必须满足该开关下的全部所选项，否则不进入候选集。

- H1 对接物理网络 BGP / underlay 路由。
- H2 多网卡 / SR-IOV / Multus 共存。
- H3a L7 网络策略；H3b 透明加密（WireGuard 或 IPsec）。
- H4a 固定出口 IP；H4b 双栈 IPv6；H4c 多集群互联。

**软偏好（字典序）。** 软偏好按重要性由高到低排列：① 运维简单，② 可观测性，③ 性能，④ 社区活跃度。本文按字典序理解，即先比较 ①，① 相同或无法区分时再比较 ②，依此类推。用户确认按字典序比较。

**候选范围。** 候选为 Calico、Cilium、Flannel（或 Canal）三者，Flannel/Canal 作为「够用即可」的基线。Calico 的 eBPF 数据面是 Calico 的配置变体，不作为独立候选。候选 Calico 指 OSS 版（kubespray 安装的即为 OSS）；Calico Enterprise 与 Calico Cloud 不在评估范围。

## 候选

- **Calico（OSS）**：Tigera 维护的网络与策略方案，Apache-2.0 许可。OSS 版支持 VXLAN、IPIP 与 BGP 直接对接 L3 ToR 路由器，也支持双栈；L7 策略通过 Istio 与 Dikastes 实施，WireGuard 可选。OSS 版不含 Egress 网关与 Cluster Mesh，这两项仅见于 Enterprise 与 Cloud 版。
- **Calico-eBPF（Calico 的配置变体）**：不是独立候选。它把数据面切换为 eBPF，并替换 kube-proxy，要求内核 5.10 以上，启用后需要按 Calico 文档处理 kube-proxy 替换。本文仅在 Calico 维度下评估它的代价。
- **Cilium**：基于 eBPF 的 CNI，内置 Hubble 观测，提供 Egress Gateway、双栈、Cluster Mesh 与 WireGuard / IPsec 加密。Cilium 已于 2023 年 10 月毕业为 CNCF Graduated 项目。它的 BGP Control Plane 是控制面路由通告机制（不把对端学到的 BGP 路由写回主机 Linux 内核路由表，本机 Pod 数据面仍由 Cilium eBPF 负责）。
- **Flannel / Canal**：Flannel 只负责网络，默认 VXLAN。Flannel 自身不含 L7 策略，证据缺（D11a 记为缺证据）；Canal 侧的 application layer policy 为可选启用（△）。Flannel 的官方后端清单未列 BGP（缺席证据）；Canal 是 Flannel 网络加 Calico 策略的组合，manifest 中 BGP 显式关闭（✗）。它们是「够用即可」的基线，不是性能或可观测性的候选。

## 评估维度

评估方法是先用硬约束淘汰候选，再按软偏好字典序比较剩下的候选。四项场景开关均已确认出现，硬约束均生效；单元格中「缺证据」表示该格没有 ✓ 或 △ 级的事实支持。维度与需求对应关系如下：D1 至 D4 分别对应软偏好 ① 至 ④，D5 对应 10–1000 节点规模，D6 对应 Ubuntu 22.04–24.04 内核与 kubespray 基线，D7 对应团队 eBPF 经验，D8 对应多集群维护与场景开关，D9 至 D12 分别对应 H1、H2、H3、H4。

| 维度 | Calico | Cilium | Flannel/Canal |
| --- | --- | --- | --- |
| D1 运维复杂度（软偏好①、多集群维护） | 默认 VXLAN，eBPF 与 WireGuard 默认关；大规模升级须单独保持 Typha | 升级前须做 pre-flight 检查；kubespray 启用 WireGuard 仅需 2 个变量 | 默认 vxlan；Canal 须手工设置 Pod CIDR 标志 |
| D2 可观测性（软偏好②） | OSS 自带 flow logs 与 Whisker，3.30 起默认安装；Felix 指标可导出 | Hubble 节点级 API，经 Relay 得集群级视图；L7 可见性需开启 L7 proxy | Flannel 缺证据；Canal 的 Felix 指标默认关闭 |
| D3 数据面性能（软偏好③、10–1000 节点规模） | OSS 无数字；eBPF 仅有 2020 年厂商自测的定性表述（△）；10–1000 节点缺证据 | 1000 节点厂商测试，agent 平均 CPU 0.15%，内核 5.4（△）；第三方 3 节点 TCP 2.28 Gbps 对 Calico 377 Mbps（△）；中间规模缺证据 | host-gw 仅有定性表述（△）；无数字 |
| D4 社区活跃度（软偏好④） | 窗口内 14 个稳定版；由 Tigera 维护；CNCF 项目页未列出 | 窗口内稳定版 41 次；issue 创建 1100、关闭 1163；CNCF Graduated；48 名 committer 中 40 名属 Isovalent | 窗口内 12 个 tag；293 条提交中 dependabot 占 158 条；CNCF 结论依据不完整（△） |
| D5 规模适应性（10–1000 节点规模） | 全互联 BGP 适于约 100 节点，更大规模需 route reflector；建议启用 Typha；10–1000 参数表缺证据 | 大集群建议 kvstore 身份管理；默认身份上限 16k 可调；Cluster Mesh 下身份上限 65535；报告适用于 CRD 模式 200 节点以上 | 官方称可扩展到大量主机，无上限数字（△）；/16 配 /24 子网约 256 个节点子网（△推算） |
| D6 部署与内核兼容（Ubuntu 22.04–24.04） | 内核 5.10 以上；kubespray 支持 22.04、24.04；eBPF 启用页与安装页对 22.04 的表述不一；22.04 逐项测试缺证据 | 建议内核 5.10 以上；kubespray 支持 22.04、24.04；22.04 GA 的 5.15 低于部分高级特性的最低内核，22.04 HWE 6.8 满足（△推导） | WireGuard 后端要求内核 5.6 以上；22.04 GA 内核 5.15 满足；Canal 内核要求缺证据 |
| D7 团队技能依赖（团队 eBPF 经验、软偏好①） | eBPF 模式依赖 tc 与 XDP 钩子；官方给出 eBPF 排障入口；默认模式不依赖 eBPF | 数据面依赖内核 BPF，须开启对应内核配置项；DaemonSet 启动开销随节点增长；日常排障用 cilium-dbg status | VXLAN 与 WireGuard 均为内核内实现；「无 eBPF 依赖」缺证据 |
| D8 场景配置变体（多集群维护、场景开关） | 封装与模式开关多，含 IPIP、VXLAN、BGP、WireGuard、eBPF、VPP、IPsec（仅 VPP）；变体总数缺证据 | 加密为单选 ipsec 或 wireguard；Egress Gateway 需 BPF masquerading 与 kube-proxy 替换；链式部署需额外设置；变体总数缺证据 | Flannel 后端可选 vxlan、host-gw、wireguard；网络策略经 netpol.enabled 开启；Canal 变体数缺证据 |
| D9 BGP / underlay（H1） | 可直接对接 L3 ToR 路由器；OSS 列有 direct infrastructure peering；kubespray 支持 peers 变量 | 满足用户所需的通告式对接（用户已确认接受该方式）：BGP Control Plane 作为控制面路由通告机制向物理网络通告 Pod/Service 路由，不把对端学到的路由写回主机内核路由表（本机 Pod 数据面仍由 eBPF 负责）；新 BGP v2 API 自 1.16 起；BIRD 路线标为 deprecated | 不满足：flannel 官方后端清单无 BGP（缺席证据，非显式否定）；Canal 显式关闭 BGP（✗，否定证据） |
| D10 多网卡 / SR-IOV / Multus（H2） | Multus 多网络的正面证据来自 Enterprise；OSS 表格为 △；SR-IOV 缺证据；kubespray 可开启 Multus 元插件 | 官方文档明确支持与 Multus 共存（通过 `cni.exclusive=false` 配置，见 [CNI Chaining / Multus](https://docs.cilium.io/en/stable/network/kubernetes/configuration/#cni-chaining-with-generic-veth-or-multus)，✓）；SR-IOV 需经 Multus + sriov-cni 配合，未在现网实测（△） | 多网卡选择可用 --iface 指定；Multus 与 SR-IOV 缺证据 |
| D11a L7 策略（H3a） | 经 Istio 与 Dikastes 实施，需 Istio 1.22 以上；与产品对比页的归属冲突（见来源说明） | 流量经节点本地 Envoy 代理；Host Policies 中仅 DNS 支持 L7 规则 | Flannel 缺证据；Canal 的 application layer policy 为可选启用（△） |
| D11b 透明加密（H3b） | WireGuard 支持 IPv4 与 IPv6 开关；IPsec 仅在 VPP 数据面下提供 | WireGuard 为内核态实现，但 22.04 GA 5.15 上的模块可用性未取证（？），故为有条件满足，未验证前不计为已满足；不支持 mixed mode；IPsec 不支持超过 65535 节点的集群；strict ingress 需要 WireGuard | Flannel WireGuard 后端；IPsec 为实验性（△）；Canal 侧缺证据 |
| D12a 固定出口 IP（H4a） | 不满足（OSS）：OSS 无 Egress 网关，该功能仅见于 Enterprise；OSS 出口 SNAT 路径缺证据（△） | 路由全部 IPv4 与 IPv6 出口流量经指定网关节点；需 BPF masquerading 与 kube-proxy 替换同时开启；与 Cluster Mesh 不兼容 | 缺证据 |
| D12b 双栈 IPv6（H4b） | OSS 支持双栈与纯 IPv6；IPIP 不支持，仅 VXLAN | enable-ipv6 配置项可开启；IPv6 BPF masquerading 为 beta，IPv4 为 production-ready | 仅 vxlan、wireguard、host-gw（Linux）后端支持双栈；Canal 侧缺证据 |
| D12c 多集群互联（H4c） | 不满足（OSS 口径）：OSS 无 Cluster mesh，仅见于 Enterprise 与 Cloud | 默认最多 255 个集群，可调至 511，代价是本地身份数减少；所有连接集群构成单一信任域；WireGuard 下不支持 mixed mode | 缺证据 |

表中 △ 格包括：Calico 2020 年的厂商自测数据与 Cilium 的厂商 1000 节点测试、第三方 3 节点对比、Flannel 的 CNCF 结论、Cilium 对 22.04 GA 的推导、Flannel 的节点子网推算、Calico OSS 出口 SNAT、Canal 可选 L7 策略与 Flannel IPsec。H2 方面，Cilium 已有官方 Multus 共存文档证据（✓），但三方的 SR-IOV 现网组合均无测试环境实测（△/？）；按用户裁决不作淘汰依据。表中「缺证据」格对应的是 ？ 或仅有缺席证据的条目，例如 Flannel 的可观测性、Calico 与 Cilium 在 10 至 1000 节点之间的中间规模数据、三者在 22.04 GA 上的逐特性结论、Flannel 与 Canal 的 Multus 和 SR-IOV。这些格不计为事实，也不据此淘汰候选。

## 结论

选用 Cilium。H4a 与 H4c 不会出现在同一集群，三个候选在这一组合上的缺口不构成约束；Cilium 是唯一满足其余已确认硬约束的候选。Cilium 官方文档写明 Egress Gateway 与 Cluster Mesh 不兼容，但用户已确认二者不会同集群出现，故不构成本决策的约束。Cilium 的 BGP Control Plane 只作控制面路由通告，不把对端学到的 BGP 路由写回主机 Linux 内核路由表（本机 Pod 数据面仍由 eBPF 负责）；用户已确认接受该通告式对接方式（决策依据，非证据结论）。

**推导。** 硬约束已确认生效，淘汰结果如下。Flannel/Canal 在 H1 被淘汰：Canal 显式关闭 BGP（D9，✗，否定证据）；Flannel 单独只有官方后端清单不含 BGP 的缺席证据，不作为显式否定。Calico OSS 在 H4a 与 H4c 被淘汰：OSS 无 Egress 网关与 Cluster Mesh，这两项仅见于 Enterprise 与 Cloud（D12a、D12c）。Cilium 在 H1 上的能力是控制面路由通告（不把对端学到的路由写回主机内核路由表，本机数据面由 eBPF 负责），与 Calico 直接将 BGP 路由写入主机路由表的方式不同（D9）。这一差异的运维含义（推论）是：H1 的落地依赖物理网络接收 Cilium 通告的路由，而非由 CNI 把对端路由写回节点内核路由表；用户已确认接受该方式。H2（多网卡 / SR-IOV / Multus）中 Cilium 已有官方 `cni.exclusive=false` 与 Multus 共存支持（✓），但三方的 SR-IOV 组合均无测试环境实测（D10），按用户裁决不作为淘汰依据。H3b 上 Calico 有正面一手证据（D11b）；Cilium 为有条件满足（WireGuard 为内核态实现，但 22.04 GA 上的模块可用性未取证，？）；Flannel 有 WireGuard 后端证据（✓），但其 IPsec 为实验性（△）；Canal 侧缺证据；H4b 中 Flannel、Calico、Cilium 有正面证据，Canal 侧缺证据（D12b）。

淘汰后，软偏好按字典序说明剩余候选的相对位置，不再单独决定结论。① 运维简单：本文无法从证据中分出严格的先后，Flannel/Canal 与 Calico 默认模式的配置面较小（D1、D8），Cilium 的运维面较大（D1、D7），但证据中缺少 100 套集群的重复成本，证据不足以分出胜负，故不构成区分。② 可观测性：Cilium 的 Hubble 有一手的 API、Relay 与 L7 可见性证据（D2），但其在 22.04 GA 5.15 上的功能可用性未取证（？），因此 Cilium 对 Calico 的领先仅为相对领先，未被证实；Calico OSS 有 flow logs 与 Felix 指标，但应用层观测、动态抓包与 HTTP 日志仅在产品对比页的 Enterprise / Cloud 列中勾选（D2，✓表格解析）；Flannel 缺证据。在 ① 持平的前提下，② 使 Cilium 领先 Calico。③ 性能：Cilium 是唯一有大规模厂商数据的候选（D3），但数据版本较旧，属 △ 级。④ 社区：Cilium 为 CNCF Graduated，窗口内稳定版发版 41 次，issue 创建与关闭量有完整数据；Calico 仅有最近 1000 条的样本（不完整），不能据此比较 issue 处理效率（D4）。综上，① 无法分出胜负后，Cilium 在 ② 与 ④ 上领先；③ 仅 Cilium 有大规模数据，但属 △ 级。结论由硬约束决定。

**被放弃候选更好的地方。** Calico 的运维面更小：默认 VXLAN，eBPF 与 WireGuard 默认关闭（D1），数据面默认不依赖 eBPF，对 eBPF 经验一般的团队更友好（D7）；BGP 可直接对接 L3 ToR 路由器，而 Cilium 只通告路由（D9）。Flannel/Canal 组件最少，数据面为内核内 VXLAN 与 WireGuard（D7），是三者中对 eBPF 经验一般的团队最友好的一个。若 Calico 换成 Enterprise，或 H4a / H4c 不在需求内，结论会回到软偏好比较（这是范围假设，不是建议）。

**风险与代价。** Cilium 的升级前须做 pre-flight 检查；社区方面，MAINTAINERS.md 列出的 48 名 committer 中 40 名属 Isovalent（✓），维护者集中度较高；团队 eBPF 熟悉程度一般，排障需补充相关知识，工时证据缺失（D7）。Ubuntu 22.04 GA 内核 5.15 低于部分高级特性的最低内核（IPv6 BIG TCP 5.19、IPv4 BIG TCP 6.3、netkit 6.8），只有 HWE 6.8 满足表中列出的全部最低内核，这一结论为推导（△），需要在试点中验证。H4a 与 H4b 同时出现在同一集群时，IPv6 BPF masquerading 仍为 beta（✓），该组合的生产可用性不能视为已证实。H2 缺一手证据，且无测试环境可验证：Multus / SR-IOV 与主 CNI 的共存未经验证，首个出现该需求的集群需单独评估。

**22.04 GA 证据缺口。** Hubble 在 22.04 GA 5.15 上的功能可用性未取到（？），WireGuard 内核模块在 22.04 GA 上的可用性也未取到（？）。二者分别影响 D2 与 D11b 在 Ubuntu 22.04–24.04 基线下的判定：Hubble 的可观测性优势与 WireGuard 的透明加密满足均未验证，不计为已满足。

**H4a 配置前提。** 要满足 H4a（固定出口 IP），需 BPF masquerading 与 kube-proxy 替换同时开启，而仓库现状为 kubeProxyReplacement=false。因此现有 Cilium 配置须从 kube-proxy 模式改为替换 kube-proxy，这是配置变更，不是零成本，需在试点中验证。

Cilium 的 1000 节点数据来自 Kubernetes 1.18 与内核 5.4，不能直接代表当前版本。

**迁移成本。** 本决策在新建集群时做，不涉及在已有集群中途更换。仓库现状为 Cilium（✓），选择 Cilium 与现状的 CNI 一致，但配置上并非零成本：若要满足 H4a，须把 kube-proxy 替换由 false 改为开启（见风险与代价）。若未来改选 Calico，仓库中的卸载记录显示须先删除 APIServer 与 Installation CR 再卸载，且 cni.uninstall 默认关闭，需手工清理残留（△），这是切换的已知代价。

## 何时应当重新评估

- 出现需要 Multus / SR-IOV 与主 CNI 共存的集群，或获得可验证的测试环境：届时需重新判定 H2，结论可能改变。
- 现网 ToR 无法与 Cilium 的通告式路由完成对接。
- 需求中出现必须由 CNI 自身编程 underlay 路由的场景，Cilium 只通告路由的差异会改变 H1 的判定。
- Calico 以 OSS 之外的形式（Enterprise 或 Cloud）进入候选，Egress 网关与 Cluster Mesh 的淘汰理由随之失效。
- Cilium 或 Calico 发布主版本升级并引入破坏性变更（以官方 releases 与 upgrade notes 为准）。
- 试点集群在 Ubuntu 22.04 GA（内核 5.15）上验证失败，即 Cilium 所用特性在 GA 内核上不可用，且无法升级到 HWE 6.8。
- 10 至 1000 节点之间的中间规模出现可复现的 Cilium 与 Calico 吞吐或 CPU 对比数据，结果与现有厂商 1000 节点测试及第三方 3 节点对比的趋势相反。
- 节点数超过 1000 的集群被确认存在，或 Cluster Mesh 所需的 255 个集群上限被业务超出。

**来源说明。** 本文基于各候选官方文档、GitHub 发行与 issue 统计、kubespray 配置基线及用户授权只读调研的现有集群配置仓库（未在运行态验证），评估窗口为 2025-04-12 至 2026-04-12，证据核对日期为 2026-04-12。正文事实只取 ✓ 与 △ 级条目，推论不作为事实使用。来源冲突一条：OSS 文档的 Istio/Dikastes 页称 Calico OSS 可实施 L7（HTTP）策略（✓），而产品对比页将「Application layer policy」列为 Enterprise / Cloud 独有（✓取值）；本文 D11a 的 Calico 格以 OSS 文档为准，并保留该冲突。

仍为 ？ 的条目包括：是否存在超过 1000 节点的集群、「够用即可」的标准、D3 与 D4 的目标指标、Ubuntu 22.04 与 24.04 的具体内核版本与 kubespray 版本是否固定、团队 eBPF 熟悉程度「一般」的量化标准。H2 的 SR-IOV 组合无测试环境实测（Cilium 与 Multus 共存已有官方文档依据 `cni.exclusive=false`）。另有 Canal 侧的内核与双栈证据仍缺。仓库内的 OS 基线、KPR 说法与节点数存在矛盾，未作为事实使用。

本文已于 2026-04-12 拍板，`status: decided`，结论为选用 Cilium。决策依据包括用户对 H4a 与 H4c 不在同一集群的确认、对 H1 通告式对接的接受；H2 的 SR-IOV 现网组合待测试环境验证。
