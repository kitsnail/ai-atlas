---
title: 超节点怎么读：一张地图，五个站
description: 超节点把网络问题换成了物理距离问题：域内每扩一倍，铜缆长度和功率密度各撞一次上限。五个站，一条读法。
stage: seedling
sidebar:
  order: 0
---

两块显卡想一起算，只有两条路：走网络，或者靠得更近。走网络那条归 [AI 网络怎么读](/explain/network/)——拥塞、尾延迟、无损链路，都是域外的事。本图讲超节点（supernode）的域内：把以太交换机的活交给铜背板与 NVLink 交换托盘，网络问题就地消失，换来两个物理量，线有多长、电有多密。纵向扩展（scale-up）域每扩一倍，这两个量就各逼近一次上限；而域外一步没变，仍是那张普通网络。

图 1 看的是域内与域外各自付哪一种账。

<figure class="atlas-figure">
  <img src="/diagrams/supernode/overview-map.svg" alt="超节点五站地图：域外走交换机与光纤，域内为 scale-up 域并撞上铜缆长度与功率密度两道物理墙，对应五个站点" />
  <figcaption>图 1　超节点域内与域外的边界，以及五个站各自回答的问题。</figcaption>
</figure>

五站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [scale-up 域是什么](/explain/supernode/what-is/) | 「一柜一域」买到了什么；域和一台机器差在哪 |
| 2 | [铜与光的长度税](/explain/supernode/copper-vs-optics/) | 铜能拉多长，越过界线换光，谁在付这笔账 |
| 3 | [域内拓扑](/explain/supernode/domain-topology/) | 一层交换与两层交换，all-reduce（全归约）各走几步 |
| 4 | [功率与液冷](/explain/supernode/power-and-cooling/) | 机柜功率怎么算出来；为什么必须液冷 |
| 5 | [交付与运维](/explain/supernode/delivery-and-operations/) | 整柜交付；一张卡坏了，域要不要停 |

按顺序读，25–30 分钟；带问题来，走[附录的三条路线](/explain/supernode/appendix/)。只关心「这套卡够不够我的模型」，直接第 1、3 站；要动机房的水和电，直接第 4、5 站。

一句话：域内省下的网络开销，全部转成铜的长度和电的密度；出了这道柜门，仍旧是网络图。
