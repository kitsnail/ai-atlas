---
title: 推理集群决策索引
description: AI 推理集群架构与调度方案的选型记录，写清需求、约束、评估维度、结论与重评条件。
sidebar:
  order: 0
---

本目录记录 AI 推理集群层面的架构与调度选型，每篇从硬约束与评估维度推出结论。

| 决策 | 结论摘要 |
| --- | --- |
| [单实例混跑与 PD 分离的选择](/decide/inference/prefill-decode-disaggregation-vs-colocated/) | 2–8 节点 Kubernetes 集群默认选用混跑 + 轻量 KV 感知路由，跨过规模与冷长文门槛再引入 PD 分离 |

先补背景机理与指标口径，见 [AI 推理集群怎么读](/explain/inference/)。
