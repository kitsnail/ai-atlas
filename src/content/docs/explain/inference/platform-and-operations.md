---
title: 第 6 站 平台与运维
description: 推理平台分数据面、控制面与观测面五层；上 Kubernetes 需闯整组准入、百 GB 权重冷启动与流式排空三关，排障必须逐层取证。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
平台不生产算力，只保证算力**按时到位、按量分配、坏了可见**。在线推理上 Kubernetes 最常死在整组准入、冷启动与流式排空三关，排障必须五层逐层取证。
:::

<figure class="atlas-figure">
  <img src="/diagrams/inference/five-layers.svg" alt="推理平台五层架构：左侧数据面三层，右侧旁路控制面与观测面" />
  <figcaption>图 1　数据面（①→③→④）与旁路控制面（②）、观测面（⑤）的分工与失败面。</figcaption>
</figure>

## 在线请求只走数据面三层，控制面与观测面在旁路兜底

请求沿数据面依次穿过 **① 网关路由 → ③ 推理引擎 → ④ GPU 与节点**；**② 调度与扩缩容**在旁路供给副本，**⑤ 端到端观测**汇总真实体验：

| 层 | 管什么（典型机制） | 排障查什么 | 常见假象 |
| --- | --- | --- | --- |
| **① 网关路由** | 转发、限流、端点选择器（Endpoint Picker，EPP）按 KV 水位与前缀缓存亲和选副本 | 路由延迟、429、后端池 | `Running` 未入池 |
| **② 调度与扩缩容** | [扩展资源与 Device Plugin](/explain/infra/what-is-extended-resource/)、[动态资源分配（Dynamic Resource Allocation，DRA）](/explain/infra/dynamic-resource-allocation/)、整组调度（gang scheduling）、LeaderWorkerSet 多机编排、KEDA（Kubernetes Event-driven Autoscaling） / Prometheus Adapter + 水平 Pod 自动扩缩器（Horizontal Pod Autoscaler，HPA） | `Pending`、Events、`spec.suspend` | `Running` 当成已就绪（`Ready` 为 `False`） |
| **③ 推理引擎** | 连续批处理、KV 池管理、单请求执行 | 队列深度、KV 使用率、TTFT/TPOT | 改指标名静默抓空 |
| **④ GPU 与节点** | 算力、HBM、卡间与跨机互联 | DCGM 利用率、显存、链路错 | `utilization.gpu` 高当健康 |
| **⑤ 端到端观测** | 业务视角体验 | 成功率、排队时长、TTFT 分位 | 只看单层或均值漏 p99 |

HPA 绝不能按 CPU 或 `utilization.gpu` 扩缩推理服务，必须经 KEDA 或 Prometheus Adapter 绑定第 3 站的队列深度与 KV 使用率指标。

## 推理上 Kubernetes 最常死在整组准入、百 GB 冷启动与流式断连三道关

- **第一关（分不到卡）——整组准入与配额死锁**：第 5 站的 671B 跨机实例需 16 卡同时就位，缺 gang scheduling 会两副本各占 8 卡死锁；排查除看 `Pending` Pod 的 `FailedScheduling` 事件，还要防 `ResourceQuota` 拦在 ReplicaSet 层或批队列控制器 Kueue 挂起 `spec.suspend`（连 Pod 都不建）。
- **第二关（起不来）——百 GB 权重冷启动被探针误杀**：70B～671B 拉取加载权重加 CUDA Graph 编译耗 3～10 分钟，`Running` 时 `/health` 尚未就绪。短超时 `livenessProbe` 会在加载完前反复杀容器死循环；须用宽限 `startupProbe` 护航，再由 `readinessProbe` 挡住网关过早切流。
- **第三关（缩容断流）——长流式输出（Server-Sent Events，SSE）被掐断**：32K Reasoning 生成常持续一两分钟，发布或缩容若套用常规 30 秒 `terminationGracePeriodSeconds` 强杀会大片报错；必须先网关摘流，待引擎在途请求 `num_requests_running` 归零再退出。

```bash
curl -s -o /dev/null -w 'HTTP=%{http_code} total=%{time_total}s\n' http://<gateway>/v1/models
kubectl get pods -A -o wide | grep -E 'Pending|0/[1-9]|CrashLoopBackOff'
kubectl get events -A --sort-by=.lastTimestamp | tail -n 20
```

先探网关返回码（`429` 限流 / `503` 无就绪后端）与端到端耗时，再筛异常 Pod 与最新事件抓 `FailedScheduling` 或 `Unhealthy` 杀容器记录。

## 每项平台兜底机制都带新单点，指标断链就会静默退化

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **gang scheduling** | 防多机多卡半组死锁 | 等待变长、难凑碎片 | 整组长期 `Pending`、缺额齐等 |
| **按 KV/队列扩缩容** | 贴合推理水位抗波峰 | 受冷启动与指标链拖累 | 扩容后 TTFT 仍高；断链不扩 |
| **权重缓存与优雅排空** | 加速冷启、保 SSE 不断 | 需本地缓存与更长宽限 | 启动反复杀或发布大片断流 |
| **按 KV 亲和路由（EPP）** | 提缓存命中、均 KV 负载 | 网关成单点、强绑指标名 | 延迟升；引擎改指标名后 EPP 与 KEDA 静默失明 |

:::caution[四个容易踩的平台误判]
- **Pod `Running` = 健康** → 权重可能仍在加载或未过 `readinessProbe`，网关尚未切流。
- **GPU 利用率高 = 良好** → `utilization.gpu` 高常是排队或带宽瓶颈，切忌接入 HPA。
- **扩出新卡 = 扩容完成** → 未优化冷启动或探针过短，追不上波峰反陷重启循环。
- **升引擎不核指标名** → 指标名一变引擎不报错，EPP 与 KEDA 却静默失明。
:::

**一句话复述。** 网关按 KV 选路、调度整组给卡、探针护住百 GB 冷启动、缩容排空长连接；五层逐层取证，永远别信单一的 Running 或 GPU 利用率。

**自检：新上线的 70B 推理 Pod 状态一直是 Running，但每隔 2 分钟重启一次、网关持续报 503，你第一步查什么、多半是哪里配错了？**

<details>
<summary>核对思路</summary>

先执行 `kubectl describe pod <pod-name>` 看 Events 里是否有 `Liveness probe failed` 导致容器被杀，再看容器日志停在加载权重还是捕获 CUDA Graph。根因通常是未配 `startupProbe`（或超时小于 140 GB 权重加载时长），被 `livenessProbe` 在就绪前误杀。

</details>

六站到这里全部走完：回到 [AI 推理集群阅读地图](/explain/inference/) 俯瞰全局，或遇到现场问题时直接查 [附录三条路线与术语速查](/explain/inference/appendix/)。

**延伸阅读。**

- [Kubernetes Device Plugin](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/) / [DRA](https://kubernetes.io/docs/concepts/scheduling-eviction/dynamic-resource-allocation/) —— GPU 分配。
- [Kueue](https://kueue.sigs.k8s.io/docs/concepts/) / [LeaderWorkerSet](https://github.com/kubernetes-sigs/lws) —— 整组准入与多机编排。
- [Gateway API Inference Extension](https://gateway-api-inference-extension.sigs.k8s.io/) —— EPP 按 KV 选路。
- [vLLM Metrics](https://docs.vllm.ai/en/latest/usage/metrics.html) / [DCGM Exporter](https://github.com/NVIDIA/dcgm-exporter) —— 引擎与 GPU 指标。
