---
title: 多网卡 Pod 的回包为什么可能走错：出口由路由表与默认路由决定
description: 入的路不等于出的路；回包出口由策略路由选中的路由表决定，而严格模式 rp_filter 反向查表不命中源策略规则时会直接丢包。
stage: seedling
sidebar:
  order: 12
---

**入的路不等于出的路。** 请求从 Pod 的 `net1` 进来，回包却从 `eth0` 出去，是多网卡 Pod 最常见的异常。Pod 拥有独立的网络命名空间，路由表与策略规则都在命名空间内各自独立。回包从哪块网卡出去，由内核按策略路由选中的路由表及其默认路由决定，与请求从哪块网卡进来无关。

单网卡 Pod 只有一条默认路由，不存在分流问题。加上第二块网卡后，如果把两条默认路由都塞进同一张 `main` 表，内核只会选用优先级更高的一条（通常指向 `eth0`）。同一张路由表不应配两条默认路由：要让每块网卡按各自网关出站，必须借助策略路由（`ip rule`）分表——例如主网卡继续走 `main` 表，副网卡 `net1` 单独建一张自定义表（如表 `101`），各表维护各自的直连路由与默认路由。

内核查表时按 `ip rule` 优先级从小到大匹配：默认优先级 `0` 查 `local` 表，`32766` 查 `main` 表，`32767` 查 `default` 表。当管理员在 `main` 表之前插入一条源地址规则（`from <net1_ip> lookup 101`），源 IP 为 `net1` 的回包就会先命中表 `101`，经 `net1` 的网关发出；其余流量继续落入 `main` 表，经 `eth0` 发出。

<figure class="atlas-figure">
  <img src="/diagrams/infra/pod-egress-routing.svg" alt="Pod 内 ip rule 按优先级先匹配源地址 net1_ip 查表 101 经 net1 出口，其余落入 main 表经 eth0 出口" />
  <figcaption>图 1　ip rule 先按源地址分表，再由各自路由表的默认路由决定出口网卡。</figcaption>
</figure>

更隐蔽的坑在于内核的反向路径校验（`rp_filter`）。Linux 内核 `fib_validate_source()` 执行反向校验时**确定会走策略路由规则（`fib_lookup`）**；但入站包反向查询是把「对端源 IP」当作目的地址去查，不会命中按「本机 `from <net1_ip>`」写的源策略规则，从而落入 `main` 表，默认路由回指 `eth0`。因此，在严格模式（`rp_filter=1`）下，从 `net1` 进来的跨网段包会因「入接口不是反向最佳出口」被内核静默丢弃。多网卡场景下，需对副接口启用宽松模式（`rp_filter=2`，只要源地址在任意接口可达即放行），或在路由表中精确配置去往对端子网的路由。

出错时的典型表现分两类：若 `rp_filter=1` 触发静默丢包，抓包可见包已到达 `net1` 但应用收不到请求；若入站放行但缺少源策略路由，回包会顶着 `net1` 的源 IP 从 `eth0` 发出，在有状态防火墙或对端设备上被丢弃，表现为连接无法建立。

排查时在 Pod 内执行两条只读命令，先看策略规则是否按 `net1` 源地址分表，再核对 `main` 表与自定义表的默认路由：

```bash
kubectl exec <pod 名> -n <命名空间> -- ip rule show
kubectl exec <pod 名> -n <命名空间> -- ip route show table main
```

若 `ip rule` 里没有 `from <net1_ip>` 规则，且 `main` 表默认路由指向 `eth0`，回包必然从 `eth0` 走掉。附加网卡的 NAD 与 Multus 装配链路见[Multus 与 NetworkAttachmentDefinition](/explain/infra/multus-and-network-attachment-definition/)。

**一句话复述。** 同一张表不配两条默认路由，用 `ip rule` 按源地址分表才能让多网卡各走各路；同时别忘 `rp_filter=1` 反向查表落入 `main` 表会静默丢包。

**延伸阅读。** [Linux Kernel IP Sysctl (`rp_filter`)](https://docs.kernel.org/networking/ip-sysctl.html) · [ip-rule(8) — Routing Policy Database Management](https://man7.org/linux/man-pages/man8/ip-rule.8.html)
