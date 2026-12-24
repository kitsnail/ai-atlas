---
title: 附录 三条路线与术语速查
description: 同一个域，三种读者各问一句：装得下吗、为什么慢、机房怎么改；三条路线分开走，末尾附会挡路的术语。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着问题来，走对应路线；三条都对不上，回[地图](/explain/supernode/)按顺序读一遍（25–30 分钟）。

## 路线 A　我的并行组装得进一个域吗

产出是一句判断：最大并行组卡数有没有超过当前一代单域 72 卡；超过了，跨柜那一跳必须单独记进预算。

1. **[第 1 站 scale-up 域是什么](/explain/supernode/what-is/)**：先数域有多大。当前一代单域 72 卡仍是 18 个操作系统实例；判据是参与卡数 N 对域卡数 D，IMEX 域靠 `nodes_config.cfg` 声明。
2. **[第 3 站 域内拓扑](/explain/supernode/domain-topology/)**：all-reduce 每 rank 通信量是 2(N−1)/N 份，贴着 2 份封顶；拓扑不改通信量，只决定单层一跳还是两层两跳。

不看：第 2、4、5 站。长度税讲为什么扩不了，水电与交付讲怎么落地，都不改变这一次「装不装得下」的判断。

## 路线 B　训练慢了，或域只认到一半卡

产出是一个定位结论：问题出在配置、铜链路还是多出来的那一跳，而不是一上来就换卡。

1. **[第 5 站 交付与运维](/explain/supernode/delivery-and-operations/)**：先查 Fabric 的 `State` 与 `Status`，把「域没配好」和「卡或线坏了」分开；扩容漏改 `nodes_config.cfg`，新节点就在 IMEX 域外。
2. **[第 1 站 scale-up 域是什么](/explain/supernode/what-is/)**：用 N 对 D 判断通信是否出柜；跑 `nvidia-smi nvlink --status` 数 18 条链路，少一条就是掉了一角。
3. **[第 2 站 铜与光的长度税](/explain/supernode/copper-vs-optics/)**：链路反复重训练、link flap、CRC 误码上涨，先查铜连接器与走线匣，不要先换交换芯片。
4. **[第 3 站 域内拓扑](/explain/supernode/domain-topology/)**：并行组换到跨柜布局后 step time 掉一截且带宽没跑满，那是多一跳的账；层数只能从域规模和柜数反推。

不看：第 4 站，除非机房温度正常但单卡降频——那是热的账，不是网络的账。

## 路线 C　机房要改水改电，柜怎么交付

产出是一页改造清单：配电与冷量按哪个口径立项、液冷接到哪、业务按什么粒度做容量规划。

1. **[第 4 站 功率与液冷](/explain/supernode/power-and-cooling/)**：功率按部件加，散热按热容除。当前一代整柜 264 kW 是装机容量，配电与冷量按它立项；实测功耗读 PDU，通常低一大截。
2. **[第 5 站 交付与运维](/explain/supernode/delivery-and-operations/)**：交付按柜、故障按托盘、控制面按域；有一柜 72 卡、两柜各 36 卡、一柜 36 卡三种摆法；整柜冷重启按分钟计，业务须按整域不可用规划。

不看：第 1、2、3 站的链路与算法推导。机房只需要知道为什么这么密，不需要会算 all-reduce。

## 术语速查

只收正文出现过、第一次遇到会挡路的词；一句话说不清的，点「站」直链回对应站读。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| NVLink 域 | 不经主机网络、能直接互访的一组卡 | [1](/explain/supernode/what-is/) |
| 节点 | 一个至少带一块 GPU 的操作系统实例 | [1](/explain/supernode/what-is/) |
| IMEX 域 | 配置里声明、决定谁算同域的成员集合 | [1](/explain/supernode/what-is/) |
| 计算托盘（tray） | 2 CPU 加 4 GPU、共用一个系统实例的抽屉 | [1](/explain/supernode/what-is/) |
| 交换托盘 | 装 NVLink 交换芯片、把域连成一片的托盘 | [2](/explain/supernode/copper-vs-optics/) |
| 无源背板 | 不供电、不做光电转换的铜连接段 | [2](/explain/supernode/copper-vs-optics/) |
| 走线匣（cable cartridge） | 柜后盲插连接器汇成的一束铜 | [2](/explain/supernode/copper-vs-optics/) |
| 盲插连接器 | 托盘推入即接、不用逐根插的柜内接口 | [2](/explain/supernode/copper-vs-optics/) |
| OSFP | 可插光模块或铜缆的面板接口规格 | [2](/explain/supernode/copper-vs-optics/) |
| 符号率 | 每秒传多少符号；翻一倍，铜长剩约七成 | [2](/explain/supernode/copper-vs-optics/) |
| link flap | 链路反复断开重连，先查线缆 | [2](/explain/supernode/copper-vs-optics/) |
| CRC 误码 | 链路传输出错计数，连接器脏了会涨 | [2](/explain/supernode/copper-vs-optics/) |
| DAC | 机柜外的直连铜缆，不是柜内背板 | [2](/explain/supernode/copper-vs-optics/) |
| AOC | 有源光缆，两端都要供电转换 | [2](/explain/supernode/copper-vs-optics/) |
| all-reduce | 所有 rank 求和后人人拿到结果 | [3](/explain/supernode/domain-topology/) |
| rank | 参与一次集合通信的一个进程 | [3](/explain/supernode/domain-topology/) |
| NCCL | NVIDIA 集合通信库，按拓扑自选环或树 | [3](/explain/supernode/domain-topology/) |
| 非阻塞 | 二层交换不做收敛，端口全给带宽 | [3](/explain/supernode/domain-topology/) |
| 装机容量 | 电源架能送出的上限，配电按它设计 | [4](/explain/supernode/power-and-cooling/) |
| 实测功耗 | PDU 或电源遥测读到的当前值，通常低一截 | [4](/explain/supernode/power-and-cooling/) |
| PSU | 电源架里的电源模块 | [4](/explain/supernode/power-and-cooling/) |
| PDU | 机柜配电单元，读数看实测功耗 | [4](/explain/supernode/power-and-cooling/) |
| DLC | 冷板液冷，冷却液直接送到芯片 | [4](/explain/supernode/power-and-cooling/) |
| CDU | 冷却液分配单元，接一次侧水管 | [4](/explain/supernode/power-and-cooling/) |
| TDP | 芯片热设计功耗，不含风扇与转换损耗 | [4](/explain/supernode/power-and-cooling/) |
| 混合冷却 | GPU 与 CPU 走冷板，其余仍风冷 | [4](/explain/supernode/power-and-cooling/) |
| BMC | 托盘的带外管理控制器 | [5](/explain/supernode/delivery-and-operations/) |
| NMX-C | 只跑在一个交换托盘上的域控制器 | [5](/explain/supernode/delivery-and-operations/) |
| FM | 跟着域控制器跑的 Fabric Manager | [5](/explain/supernode/delivery-and-operations/) |
| TOR | 柜顶管理交换机 | [5](/explain/supernode/delivery-and-operations/) |
