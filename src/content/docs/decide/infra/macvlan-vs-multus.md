---
title: macvlan 主网络与 Multus 第二网络的选择
description: 默认用 Multus 按需加网卡；只有整集群去封装时才换 macvlan 主插件，代价是自己补节点接口和两条 DNS 补丁。
status: evaluating
verdict: "建议默认用 Multus 加 macvlan 的 NAD；整集群去封装时改用 macvlan 主插件，待确认"
decidedAt: 2026-04-12
stage: seedling
---

## 需求

本决策比较两种把 Pod 接入二层网络的部署形态。读者是平台工程师与技术负责人：正文写成能自己查、自己敲的样子，结论段写成能直接拿去拍板的样子。用户确认了四项：第一，没有具体集群，做纯技术比较；第二，不设硬约束，两种形态都进入候选；第三，软偏好按字典序为 ① 成熟度与可预测性 ② 运维简单 ③ 性能；第四，结论写成条件式，可逆性不作为排序依据。评估基线为 kubespray v2.27 与 Multus 4.2.2 的默认值，核对日期 2026-04-12。

**先排除一个误解。** 这两个东西不在同一层，严格讲不是互斥选项。macvlan 是一种 CNI 插件，`kube_network_plugin: macvlan` 意味着整个集群的 Pod 网络换成它；Multus 是一个元插件，本身不实现网络，只把额外的 CNI 调用转交给次级插件。所以「用 Multus」时，被转交的可能正是 macvlan。真正要选的是：让 macvlan 接管全部 Pod，还是只给部分 Pod 加一块由 macvlan 提供的网卡。

## 候选

**A　macvlan 作主 CNI。** 设 `kube_network_plugin: macvlan`，用 `macvlan_interface` 指定父接口（默认 `eth0`）。kubespray 的 macvlan 角色会写 `/etc/cni/net.d/10-macvlan.conf`，`subnet` 取该节点的 `node_pod_cidr`，网关是网段第一个地址，并在宿主机上建一个 `mac0` 接口承载这个网关地址。节点之间不封装，靠角色注入的静态路由互通，下一跳是对方的 `access_ip`；`enable_nat_default_gateway` 默认为 true 时，再插一条 MASQUERADE 让 Pod 出公网。

**B　Multus 加第二网络。** 主 CNI 不动，加 `kube_network_plugin_multus: true`。Kubespray 默认以 thin plugin 形态部署 Multus，上游独立部署亦提供 thick daemon 形态（见 [SR-IOV 在 Kubernetes 上的部署与排障](/operate/infra/sriov-on-kubernetes/)）；thin 形态取字母序第一份 CNI 配置生成 `00-multus.conf`，把主网络包在里面。之后按需建网络附加定义（NetworkAttachmentDefinition，NAD），在 `spec.config` 里写一份 macvlan 的 CNI 配置，Pod 用注解 `k8s.v1.cni.cncf.io/networks` 点名。没点名的 Pod 只有一块网卡。

<figure class="atlas-figure">
  <img src="/diagrams/infra/macvlan-vs-multus.svg" alt="左侧 eth0 下挂 mac0 与各 Pod 网卡，Pod 默认网关指向 mac0；右侧 eth0 走主 CNI、eth1 建 macvlan 第二网络，只有写了注解的 Pod 才有 net1" />
  <figcaption>图 1　左：Pod 的默认网关落在 mac0；右：只有写了注解的 Pod 才多出 net1。</figcaption>
</figure>

## 评估维度

维度只从需求推出，不按「这项技术有哪些特性」罗列。因为没有具体集群也不设硬约束，维度全部来自上述三级软偏好，D1 至 D3 一一对应。可逆性按约定只作描述，不进表、不参与排序。

| 维度 | A　macvlan 作主 CNI | B　Multus 加 NAD |
| --- | --- | --- |
| D1 成熟度与可预测性（软偏好 ①） | 角色只在 RedHat 与 Flatcar 上创建 `mac0`（`roles/network_plugin/macvlan/tasks/main.yml`，✓），其余发行版上网关地址无人承载（△，源码推断）；官方文档自带两条启用前必须打补丁的已知问题（✓）；`hairpinMode` 是无效字段（✓） | 主网络保持原样，升级与主 CNI 解耦（✓）；仓库 2016 年创建且持续活跃维护（✓）；kubespray 钉在 4.2.2，上游已到 4.3.2（✓） |
| D2 运维复杂度（软偏好 ②） | 改一个集群级开关，没有 NAD 生命周期要管（✓）；但 DNS 回包要开 `kube_proxy_masquerade_all`、关 `enable_nodelocaldns`（✓）；节点增减时静态路由随 `access_ip` 变，NAT 默认开启（✓） | 只加一个开关和若干 NAD（✓）；跨 namespace 引用受 `multus_namespace_isolation` 约束（默认 false，✓）；失败要看 Multus 与插件两段日志（✓） |
| D3 性能（软偏好 ③） | 无封装，同二层直达（△）；跨节点经宿主机转发（△） | 第二网卡同样无封装（✓，由 NAD 里的 CNI 配置决定）；主网络性能由主 CNI 决定（✓）；两种形态的吞吐对比缺证据（？） |

**D1 的第一条要拆成两半。** 源码能证实的是：macvlan 角色配置宿主机接口只有两个分支，`os_family == "RedHat"` 与 `os_family == "Flatcar"`。由此推出的是：Ubuntu、Debian、SUSE 上它只写 CNI 配置、不建 `mac0`，而 Pod 的默认网关正是 `mac0` 的地址，于是网关没有应答者。前者是 ✓，后者是 △——推断成立的前提是这些发行版上没有人另行创建 `mac0`。这条是 A 最硬的一处不确定性，官方文档里没有写，也没有实机验证。

**第二、三条是文档自己写的。** Service DNS 回包源地址异常要开 `kube_proxy_masquerade_all`（默认 false），NodeLocal DNS 不可达要设 `enable_nodelocaldns: false`（默认 true）。两条都不是可选项，是启用 A 的前置条件。

**顺带一个实现细节。** `10-macvlan.conf` 里写了 `"hairpinMode": true`，但 macvlan 插件的 `NetConf` 结构中只有 `master`、`mode`、`mtu`、`mac`、`linkInContainer`、`bcqueuelen`，没有 hairpin 字段，这行配置不会生效。它也说明这个角色在细节上没人持续盯。

## 结论

默认选 B。当「整集群去封装」是硬需求、且节点是 RedHat 或 Flatcar（或有人能自己维护 `mac0`）时，转 A。

**推导。** D1 决定结果。第一优先的软偏好是成熟度与可预测性，A 在这一维上有两处不确定：操作系统覆盖不全（只有 RedHat 与 Flatcar 建 `mac0`，其余发行版上网关无人承载，△），以及两条必须打补丁才能用的已知问题（✓）。B 在主网络上不引入任何新东西，它的不确定性集中在「第二网络配错」这一局部。D2 同向：A 的运维面覆盖全部 Pod 与节点网络配置，B 只覆盖引用过 NAD 的 Pod；A 在 D2 的唯一优势是不用管 NAD 生命周期，这一条不足以逆转。D3 没有可用的对比数字，前两维已分出胜负，按字典序不再往下比较。

**被放弃候选更好的地方。** A 的模型更简单，没有元插件这一层，每个 Pod 直接拥有一块二层接口，不存在「只有打了注解的 Pod 才有第二张网卡」的局部性。对整集群都要二层直通的场景，A 是唯一形式，B 做不到。另外，A 的 Pod 地址来自节点 `node_pod_cidr`，寻址语义与普通集群一致，不需要为每块网卡单独规划网段。

**风险与代价。** B 多一层转发，失败时日志分成 Multus 与插件两段；`multus_namespace_isolation` 默认 false，跨 namespace 引用要写 `namespace/name`，写错就是 `NoNetworkFound`。A 的代价更重：`enable_nat_default_gateway` 默认 true，出公网依赖节点上的 MASQUERADE 规则；节点增减时静态路由要跟着变；在非 RedHat、非 Flatcar 的发行版上，`mac0` 得自己建，否则 Pod 起得来但出不去。若需求里同时出现「扁平二层」与「必须提供 NetworkPolicy」，A 还需要另找策略方案，因为它本身不带策略组件（△）。

**可逆性（只描述，不参与排序）。** B 的回退是删掉注解与 NAD，影响面限于用过它们的 Pod（✓）。A 的回退要换回主 CNI 并重建 Pod 网络（△），代价与一次集群迁移相当。这一条只列出事实，不让它影响上面的排序。

**证据缺口。** 两种形态的吞吐与延迟没有可引用的对比数据（？），本文不据此排序。A 在 Ubuntu 上的实际表现来自源码推断（△），没有在实机验证；这一条是本文最需要用试点补上的。

本文依据的材料：kubespray 官方的 `docs/CNI/macvlan.md` 与 `docs/CNI/multus.md` 原文，kubespray v2.27 源码（macvlan 与 multus 角色的 tasks、defaults、templates，`kube_proxy_masquerade_all` 与 `enable_nodelocaldns` 的默认值），containernetworking/plugins 主分支的 macvlan 插件源码，以及 Multus 上游的 `how-to-use.md`。核对日期为 2026-04-12。标注 △ 的条目为推断，标注 ？ 的条目未取证。

## 何时应当重新评估

- macvlan 角色覆盖 Debian、Ubuntu、SUSE 并创建 `mac0`，D1 的第一条不确定性消失。
- kubespray 移除 `kube_network_plugin: macvlan` 这个取值，A 不再是一个可选项。
- 需求中出现「扁平二层」与「必须提供 NetworkPolicy」同时成立的集群，需要重新比较策略方案。
- 出现可复现的两种形态吞吐或延迟对比数据，且结论与本文的 D3 判断相反。
- `multus_namespace_isolation` 的默认值改为 true，跨 namespace 引用的写法与代价随之改变。
- Multus 发布主版本升级并引入破坏性变更。
