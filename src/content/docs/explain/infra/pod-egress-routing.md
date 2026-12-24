---
title: 多网卡 Pod 的回包为什么可能走错：出口由路由表与默认路由决定
description: 入的路不等于出的路；回包出口由策略路由选中的路由表决定，而严格模式 rp_filter 反向查表不命中源策略规则时会直接丢包。
stage: budding
sidebar:
  order: 12
---

:::note[核心结论]
**入的路不等于出的路。** Pod 拥有独立网络命名空间，回包出口由策略路由（`ip rule`）选中的路由表及其默认路由决定，与入接口无关；严格模式 `rp_filter=1` 会静默丢弃副网卡跨网段入包。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/pod-egress-routing.svg" alt="Pod 内 ip rule 按优先级先匹配源地址 net1_ip 查表 101 经 net1 出口，其余落入 main 表经 eth0 出口" />
  <figcaption>图 1　ip rule 先按源地址分表，再由各自路由表的默认路由决定出口网卡。</figcaption>
</figure>

## 同一张表不配两条默认路由，出口靠 ip rule 按源地址分表

单网卡 Pod 只有一条默认路由，不存在分流问题。加上副网卡 `net1` 后，若把两条默认路由都塞进 `main` 表，内核只会选优先级更高的一条（通常指向 `eth0`）。

要让主、副网卡各自按所属网关出站，必须借助 `ip rule` 分表：主网卡继续走 `main` 表，副网卡建自定义表（如表 `101`），各表独立维护直连路由与默认路由。内核按优先级从小到大查表：

```text
优先级 0     → 查 local 表
自定义优先级  → 命中 from <net1_ip> lookup 101 → 查表 101 默认路由 → 经 net1 网关出站
优先级 32766 → 未命中则落入 main 表           → 查 main 默认路由  → 经 eth0 出站
优先级 32767 → 查 default 表
```

一旦缺少 `from <net1_ip>` 规则，从 `net1` 进来的连接回包会顶着 `net1` 的源 IP 从 `eth0` 发出，被有状态防火墙或对端设备丢弃，表现为连接建不起来。

## 严格模式 rp_filter 反向查表落入 main，会静默丢弃副网卡入包

更隐蔽的坑在于内核反向路径校验（`rp_filter`）。Linux 内核 `fib_validate_source()` 反向校验**确定会走策略路由（`fib_lookup`）**，但它把「对端源 IP」当作目的地址去查，不会命中按「本机 `from <net1_ip>`」写的源策略规则。

于是反向查询直接落入 `main` 表，默认路由回指 `eth0`。在严格模式（`rp_filter=1`）下，从 `net1` 进来的跨网段包因「入接口不是反向最佳出口」被内核静默丢弃：

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **`ip rule` 源地址分表** | 让 `net1` 源 IP 回包命中表 `101` 经副网卡出站 | 每张副网卡需维护独立路由表与规则 | 缺规则时回包顶 `net1` IP 从 `eth0` 发出，建连失败 |
| **副接口设 `rp_filter=2`** | 宽松模式，源地址在任意接口可达即放行 | 弱化单接口严格反欺骗校验 | 误留 `rp_filter=1` 时抓包到 `net1` 但应用收不到 |
| **精确配置对端子网路由** | 反向查表直接指向 `net1`，无需放宽 `rp_filter` | 对端子网变更时需同步维护静态路由 | 新增对端网段后再次落入 `main` 表被静默丢包 |

## 现场两条只读命令，先查规则再核默认路由

排查时在 Pod 内执行两条只读命令，先看是否存在按 `net1` 源地址分表的规则，再核对 `main` 表与自定义表的默认路由：

```bash
kubectl exec <pod 名> -n <命名空间> -- ip rule show
kubectl exec <pod 名> -n <命名空间> -- ip route show table main
```

判读分两步：若 `ip rule` 中没有 `from <net1_ip>` 规则且 `main` 表默认路由指向 `eth0`，回包必然走错口；若规则齐全但抓包可见包到达 `net1`、应用却收不到，则指向 `rp_filter=1` 静默丢包。副网卡的 NAD 与 Multus 装配链路见[Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/)。

:::caution[三个最容易踩的多网卡路由误判]
- **请求从 `net1` 进来，回包就会自动从 `net1` 出去** → 内核发包只看策略路由命中的路由表，与入接口无关；不配 `ip rule` 源地址分表就会落回 `main` 表走 `eth0`。
- **在 `main` 表里加第二条默认路由就能分流** → 同一张表里两条默认路由只会按优先级命中其中一条，必须分表而不是堆在同一张 `main` 表。
- **在 `net1` 抓到入站包就说明网络层没丢包** → 抓包点早于 `rp_filter` 校验；`rp_filter=1` 反向查表落入 `main` 表时会把包静默丢弃，应用层根本收不到。
:::

**一句话复述。** 同一张表不配两条默认路由，用 `ip rule` 按源地址分表才能让多网卡各走各路；同时别忘 `rp_filter=1` 反向查表落入 `main` 表会静默丢包。

**自检：多网卡 Pod 在 `net1` 上抓包能看到跨网段 SYN 包，但应用无响应、也没有回包从 `eth0` 发出，优先查策略路由缺失还是 `rp_filter=1`？**

<details>
<summary>核对思路</summary>

优先查 `rp_filter=1`。策略路由缺失时入站包会被应用收到，只是回包从 `eth0` 错口发出；抓包已到 `net1` 但应用无响应且无错口回包，正是严格模式 `rp_filter=1` 反向查表落入 `main` 表静默丢包的典型表现。

</details>

下一站：[SR-IOV 是什么：PF、VF 与 numVfs](/explain/infra/sriov-concepts/)——看硬件如何切出独立 VF 直通进 Pod。

**延伸阅读。**

- [Linux Kernel IP Sysctl (`rp_filter`)](https://docs.kernel.org/networking/ip-sysctl.html) —— 内核 `rp_filter` 严格模式（`1`）与宽松模式（`2`）语义说明。
- [ip-rule(8) — Routing Policy Database Management](https://man7.org/linux/man-pages/man8/ip-rule.8.html) —— `ip rule` 优先级匹配与多路由表管理手册。
