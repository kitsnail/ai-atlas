---
title: 基础设施决策索引
description: 集群网络与底层基础设施方案的选型记录，写清需求、约束、评估维度、结论与重评条件。
sidebar:
  order: 0
---

本目录记录基础设施层面的架构与组件选型，每篇从硬约束与评估维度推出结论。

| 决策 | 结论摘要 |
| --- | --- |
| [Calico 与 Cilium 的选择](/decide/infra/cni-calico-vs-cilium/) | 新建 kubespray 集群默认选用 Cilium，保留按业务约束切换的评估边界 |
| [macvlan 主网络与 Multus 第二网络的选择](/decide/infra/macvlan-vs-multus/) | 默认用 Multus 搭配 macvlan NAD 按需加卡，仅整集群去封装时改主插件（评估中） |
