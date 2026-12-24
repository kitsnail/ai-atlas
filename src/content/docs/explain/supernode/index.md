---
title: 超节点怎么读：一张地图，五个站
description: 超节点把网络问题换成了物理距离问题：域内每扩一倍，铜缆长度和功率密度各撞一次上限。五个站，一条读法。
stage: budding
sidebar:
  order: 0
---

两张卡协作只有两条路：走网络，归 [AI 网络怎么读](/explain/network/)；靠得更近，进入超节点（supernode）的纵向扩展（scale-up）域。

把交换交给铜背板与 NVLink 交换托盘后，域内网络问题消失，换来铜缆长度和功率密度两道物理墙；出了柜门仍是普通网络。

<figure class="atlas-figure">
  <img src="/diagrams/supernode/overview-map.svg" alt="超节点五站地图：域外走交换机与光纤，域内为 scale-up 域并撞上铜缆长度与功率密度两道物理墙，对应五个站点" />
  <figcaption>图 1　超节点域内与域外的边界，以及五个站各自回答的问题。</figcaption>
</figure>

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [scale-up 域是什么](/explain/supernode/what-is/) | 「一柜一域」买到了什么；域和一台机器差在哪 |
| 2 | [铜与光的长度税](/explain/supernode/copper-vs-optics/) | 铜能拉多长，越过界线换光，谁在付这笔账 |
| 3 | [域内拓扑](/explain/supernode/domain-topology/) | 一层交换与两层交换，all-reduce（全归约）各走几步 |
| 4 | [功率与液冷](/explain/supernode/power-and-cooling/) | 机柜功率怎么算出来；为什么必须液冷 |
| 5 | [交付与运维](/explain/supernode/delivery-and-operations/) | 整柜交付；一张卡坏了，域要不要停 |

按顺序读约 25–30 分钟；带问题来直接走[附录的三条路线](/explain/supernode/appendix/)。关心模型装不装得下看第 1、3 站，要改机房水电看第 4、5 站。

一句话：域内省下的网络开销，全转成铜的长度和电的密度；出了这道柜门，仍旧是网络图。
