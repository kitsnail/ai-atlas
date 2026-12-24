---
title: 第 6 站 平台与运维
description: 网关路由、调度准入、引擎、GPU、业务指标，每层有独立的失败模式；排查要按层取证，不能凭一个数字下结论。
stage: seedling
sidebar:
  order: 6
---

**你到山顶了。** 前五站都在一台机器或一个引擎里，这一站把机器连起来，看平台如何分工：在线请求沿数据面穿过① 网关路由 → ③ 推理引擎 → ④ GPU 与节点，② 调度与扩缩容在旁路控制面供给实例，⑤ 端到端观测在旁路采集全链路信号。

<figure class="atlas-figure">
  <img src="/diagrams/inference/five-layers.svg" alt="推理平台分层架构：左侧为在线请求数据面（网关路由、推理引擎、GPU 与节点），右侧为旁路控制面（调度与扩缩容）和旁路观测面（端到端观测）" />
  <figcaption>图 1　在线请求数据面（①→③→④）与旁路控制面（②）、观测面（⑤）的分工与失败面。</figcaption>
</figure>

**三件必须记住的事。** 一是每一层有独立的失败模式，且控制面不在线上请求路径里：Pod 是 Running，只说明旁路控制面（② 调度与扩缩容）把容器拉起来了，模型可能还在加载（Ready 仍是 False），数据面的网关（①）可能还没把这个副本加进后端，层与层之间正是误判发生的地方。二是平台管的是资源和生命周期：设备插件或动态资源分配（Dynamic Resource Allocation，DRA）分配 GPU，gang scheduling 保证整组一起起，LeaderWorkerSet 管多机，KEDA 或 Prometheus Adapter 把队列深度、KV 使用率注册成外部指标，Horizontal Pod Autoscaler（HPA）才按这个值增减副本 —— HPA 自己只认 CPU、内存和 metrics API 里已有的指标。三是可观测要同时看四类指标：GPU（利用率、显存、链路错误，由 Data Center GPU Manager 即 DCGM 采集）、引擎（队列深度、KV 使用率，以及单请求的首字时间 TTFT 与每个输出 token 的耗时 TPOT）、网关（路由、限流）、业务（成功率、排队时长、首字时间的分位数）；第 2 层不在指标里，它看 Pending 原因和事件。

第 2 层有没有卡住，先看 Pending：

```bash
kubectl get pods -A --field-selector=status.phase=Pending
```

看到 Pending 的 Pod 列表；对单个 Pod 用 `kubectl describe pod <name>` 看 Events，GPU 不够、亲和性冲突会以 FailedScheduling 留在那里。配额不足要先分清是哪一种：建 Pod 之前就被 ResourceQuota 拒掉的，事件落在 ReplicaSet 或 Job 上，Pod 根本不存在，得 describe 上级对象。反过来，列表为空也说明不了第 2 层已过——被队列挂起的 Job 停在 spec.suspend，一个 Pod 都没有；服务健康更不是这个列表能回答的。

**代价与征兆。** gang scheduling 避免半组占卡，代价是调度延迟，征兆是 Pending 时间长、配额不足时整组一起等。自动扩缩容的代价是冷启动——拉镜像、拉权重、加载模型，征兆是扩容后 TTFT 仍然高。多租户限流的代价是尾请求被拒，征兆是配额打满、429 变多。按 KV 路由（EndPoint Picker，EPP）的代价是网关成为新单点，征兆是网关延迟、指标抓取失败；引擎指标名随版本变化，抓不到时会静默降级，路由看起来正常、实际已失去依据。

**容易走错的地方。** Pod Running 就当服务健康——它只表示容器起来了。GPU 利用率高就是状态好——高利用率可能正是排队。扩了卡就算扩容完成——冷启动路径没优化，扩容追不上突发。忽略版本兼容——指标名一变，路由与扩缩容会静默失效，没有报错。

**一句话检验：服务变慢了，你按什么顺序排查五层，哪一层的证据能最先排除问题？** 一句话复述：平台不生产算力，它保证算力按时到位、按量分配、坏了能被看见。六站到这里结束，回到地图，或者直接走附录的三条路线。

**延伸阅读。**

- [Kubernetes Device Plugin](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/) —— GPU 如何被声明、分配与隔离；Pod 卡在 Pending 时读。
- [DRA](https://kubernetes.io/docs/concepts/scheduling-eviction/dynamic-resource-allocation/) —— 按设备属性申请 GPU 的新模型；判断是否该从 device plugin 迁移时读。
- [Kueue](https://kueue.sigs.k8s.io/docs/concepts/) —— 队列、配额、准入的顺序；配 gang scheduling 前读。
- [Gateway API Inference Extension](https://gateway-api-inference-extension.sigs.k8s.io/) —— EPP 如何按 KV 等指标选后端；路由或扩容不生效时读。
- [LeaderWorkerSet](https://github.com/kubernetes-sigs/lws) —— 多机推理的最小抽象；多机服务起不来时读。
- [vLLM Production Metrics](https://docs.vllm.ai/en/latest/usage/metrics.html) —— 引擎侧该看哪些数；搭监控时读。
- [DCGM Exporter](https://github.com/NVIDIA/dcgm-exporter) —— GPU 侧指标从哪里来；数和预期对不上时读。
