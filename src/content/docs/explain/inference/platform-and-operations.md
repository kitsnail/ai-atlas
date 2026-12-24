---
title: 第 6 站 平台与运维
description: 网关路由、调度准入、引擎、GPU、业务指标，每层有独立的失败模式；排查要按层取证，不能凭一个数字下结论。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
平台不生产算力，它保证算力**按时到位、按量分配、坏了能被看见**。五层各有独立失败模式，线上排障必须按层取证，绝不能凭一个 `Running` 状态或 GPU 利用率下结论。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/five-layers.svg" alt="推理平台分层架构：左侧为在线请求数据面（网关路由、推理引擎、GPU 与节点），右侧为旁路控制面（调度与扩缩容）和旁路观测面（端到端观测）" />
  <figcaption>图 1　在线请求数据面（①→③→④）与旁路控制面（②）、观测面（⑤）的分工与失败面。</figcaption>
</figure>

## 五层分工与排障对照

在线请求沿数据面穿过 **① 网关路由 → ③ 推理引擎 → ④ GPU 与节点**；**② 调度与扩缩容**在旁路控制面供给实例，**⑤ 端到端观测**在旁路采集全链路信号。误判最常发生在层与层的交界处：

| 层 | 管什么（典型机制） | 排障查什么 | 常见假象 |
| --- | --- | --- | --- |
| **① 网关路由** | 转发、限流、按 KV 路由（EndPoint Picker，EPP） | 路由延迟、429 计数、后端健康状态 | 副本 `Running` 但未进后端列表 |
| **② 调度与扩缩容** | 分配 GPU（Device Plugin / 动态资源分配 DRA）、整组调度（gang scheduling）、多机编排（LeaderWorkerSet）、按队列/KV 扩缩容（KEDA / Prometheus Adapter + HPA） | Pod `Pending` 原因、Events、Job `spec.suspend` | Pod `Running` 误以为模型已加载完成（`Ready` 仍为 `False`） |
| **③ 推理引擎** | 连续批处理、KV 池管理、单请求执行 | 队列深度、KV 使用率、TTFT / TPOT | 引擎指标名升级后静默抓不到 |
| **④ GPU 与节点** | 算力、HBM、卡间/节点互联 | DCGM（利用率、显存、链路错误） | `utilization.gpu` 高误以为服务健康 |
| **⑤ 端到端观测** | 业务视角的真实体验 | 成功率、排队时长、TTFT 分位数 | 只看单层指标或平均值，漏掉 p99 |

> 注：Kubernetes 的 Horizontal Pod Autoscaler（HPA）原生只认 CPU、内存和 metrics API 已有指标，按队列深度或 KV 使用率扩缩容必须经 KEDA 或 Prometheus Adapter 注册外部指标。

## 先查控制面有没有卡在 Pending

第 2 层不在监控指标里，排查是否卡在调度先看 Pending：

```bash
kubectl get pods -A --field-selector=status.phase=Pending
```

对单个 Pending Pod 执行 `kubectl describe pod <name>` 看 Events——GPU 不够、亲和性冲突会以 `FailedScheduling` 留在那里。注意两种漏网情况：

- **配额拦截无 Pod**：建 Pod 前就被 `ResourceQuota` 拒掉时，事件落在 ReplicaSet 或 Job 上，需 `describe` 上级对象。
- **列表为空不等于过关**：被队列挂起的 Job 停在 `spec.suspend`，一个 Pod 都不会建；服务健康更不能靠这个列表证明。

## 平台能力的代价与失效信号

| 机制 | 解决什么 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **gang scheduling** | 避免多机/多卡半组占卡死锁 | 调度等待变长 | `Pending` 时间长、配额不足时整组一起等 |
| **自动扩缩容** | 应对流量波峰 | 冷启动（拉镜像、拉权重、加载模型） | 扩容完成后 TTFT 仍然居高不下 |
| **多租户限流** | 保护共享集群 SLO | 超额尾请求被拒 | 配额打满、429 变多 |
| **按 KV 路由（EPP）** | 提升前缀缓存命中、均衡 KV 负载 | 网关成新单点，强依赖指标采集 | 网关延迟上升；引擎指标名变化时静默降级、路由失据 |

:::caution[四个最容易踩的平台误判]
- **Pod `Running` = 服务健康** → 只表示容器起来了，模型可能还在加载，网关也可能尚未切流。
- **GPU 利用率高 = 状态好** → 高利用率可能正是队列排满或解码等带宽。
- **扩了卡 = 扩容完成** → 冷启动路径不优化，扩容速度追不上突发流量。
- **忽略引擎指标版本兼容** → 指标名一变，EPP 路由与自动扩缩容会静默失效且不报错。
:::

**自检：服务变慢了，你按什么顺序排查五层，哪一层的证据能最先排除问题？**  
六站到这里结束：回到 [AI 推理集群阅读地图](/explain/inference/)，或直接按问题走 [附录三条路线](/explain/inference/appendix/)。

**延伸阅读。**

- [Kubernetes Device Plugin](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/) —— GPU 如何被声明、分配与隔离；Pod 卡在 Pending 时读。
- [DRA](https://kubernetes.io/docs/concepts/scheduling-eviction/dynamic-resource-allocation/) —— 按设备属性申请 GPU 的新模型；判断是否从 device plugin 迁移时读。
- [Kueue](https://kueue.sigs.k8s.io/docs/concepts/) —— 队列、配额、准入顺序；配 gang scheduling 前读。
- [Gateway API Inference Extension](https://gateway-api-inference-extension.sigs.k8s.io/) —— EPP 如何按 KV 等指标选后端；路由或扩容不生效时读。
- [LeaderWorkerSet](https://github.com/kubernetes-sigs/lws) —— 多机推理最小抽象；多机服务起不来时读。
- [vLLM Production Metrics](https://docs.vllm.ai/en/latest/usage/metrics.html) —— 引擎侧该看哪些数；搭监控时读。
- [DCGM Exporter](https://github.com/NVIDIA/dcgm-exporter) —— GPU 侧指标来源；数值与预期对不上时读。
