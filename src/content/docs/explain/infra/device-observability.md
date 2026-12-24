---
title: 坏卡的证据与摘卡的判决：中间隔着采集、判定与动作
description: 采集留下样本与日志，判定由规则给出等级，动作由控制面执行摘除；三段各归其主，指标正常不等于节点健康。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
坏卡的证据离硬件最近，摘卡的判决离硬件最远。中间隔着采集、判定与动作三段，各归其主；指标正常不等于卡健康，上报自定义条件也不会自动把节点摘出调度。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/device-observability.svg" alt="信号、判定、动作三层自下而上衔接：从 Xid 与指标到规则告警，再到设备插件标不健康或控制器打污点" />
  <figcaption>图 1　信号、判定、动作三层各归其主：越靠下越早，越靠上影响面越大。</figcaption>
</figure>

## 故障到摘卡必须走完采集、判定与动作三段

一块 GPU 出故障后，原始痕迹与控制面摘除隔着三层职责边界：

```text
1. 采集：DCGM 周期抓指标存主机内存；驱动向内核日志写 NVRM: Xid
2. 判定：DCGM 规则判 warning/failure；查 Xid 目录动作键；NPD 转 NodeCondition/Event
3. 动作：Device Plugin 标 Unhealthy 扣 allocatable；或健康控制器打 Taint 驱逐作业
```

NVIDIA 数据中心 GPU 管理器（DCGM）按间隔采集字段，样本仅缓存在主机内存且受上限约束，进程退出即丢失；采集层只留证据，不下坏卡结论。

## 指标正常不等于卡健康，结论只能由规则给出

DCGM 健康检查分两级：`warning` 表示查出异常但不阻止当前作业完成，`failure` 才代表作业很可能受损或中断。驱动日志需先按 `NVRM: Xid` 找全并核对卡号，再查 Xid 目录定义（如 `RESET_GPU` 属租户可执行动作，不能照字面猜）。

节点问题检测（Node Problem Detector，NPD）把永久问题写进 `NodeCondition`，临时问题发成 `Event`。单看「指标正常」不能推出「卡健康」，原因有三：

- **阈值由规则定**：PCIe 链路 replay 一分钟超 8 次，DCGM 报 `warning` 而非 `failure`。
- **覆盖与窗口有限**：`Healthy` 仅说明已启用规则在保留窗口内无事故，不代表覆盖全部子系统。
- **字段受平台制约**：字段清单只是元数据目录，换代卡或平台仍可能取不到值。

## 摘除动作归控制面，NPD 自定义条件不会翻 NotReady

采集侧只见本机痕迹，缺少集群调度与作业上下文，不能直接摘卡：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **DCGM 采集与规则** | 缓存指标并产出 `warning` / `failure` | 内存缓存易失，受规则与卡型限制 | 进程重启丢历史，或报 `Healthy` 却漏报 |
| **NPD 上报条件** | 永久故障写 `NodeCondition`，临时写 `Event` | 自定义条件不改 `Ready`，不触发 50s 宽限期 | 已有故障条件但新任务仍调度上来 |
| **Device Plugin 标不健康** | 标 `Unhealthy`，kubelet 扣减 `allocatable` | 仅拦新调度，不驱逐在跑作业 | `allocatable` 减少，旧 Pod 仍卡死 |
| **独立健康控制器** | 读条件或指标后打 Taint 并驱逐作业 | 需维护控制面策略与防误杀阈值 | 节点反复隔离或长期无人打污点 |

## 排障要把宿主机 Xid 日志与控制面状态两头对照

两条只读命令分别核对硬件信号层与集群控制面：

```bash
dmesg -T | grep -i xid
kubectl describe node <节点名>
```

第一条查宿主机内核日志有无 `NVRM: Xid`；第二条核对 `Conditions`（含 NPD 自定义条件）、`Allocatable` GPU 数是否扣减，以及 `Taints` 是否已打隔离污点。

:::caution[三个最容易踩的坏卡观测误判]
- **以为 NPD 写自定义条件节点就会变 NotReady** → 自定义条件不翻 `Ready` 为 `False`，也不触发默认 50 秒的 `NodeMonitorGracePeriod`。
- **看到 DCGM 报 Healthy 就断定整卡无故障** → `Healthy` 只表示已启用规则在保留窗口内无事故，不代表全子系统无隐患。
- **见 Xid 的 `RESET_GPU` 就照字面直接重启节点** → 动作键属租户可执行范畴且有明确定义，须查 Xid 目录后再操作。
:::

**一句话复述。** 信号离硬件最近，动作离硬件最远：采集留痕迹，规则给判定，Device Plugin 扣减 allocatable 或健康控制器打污点完成摘除。

**自检：宿主机 `dmesg` 已刷出 `NVRM: Xid`，NPD 也写了自定义 `NodeCondition`，为何新 GPU Pod 仍调度上来？**

<details>
<summary>核对思路</summary>

NPD 自定义条件不会自动翻转 `Ready`。新任务仍落上来，说明两条摘除路径都未接通：Device Plugin 未将坏卡标 `Unhealthy`（`allocatable` 未扣减），且缺少读该条件并打 Taint 的独立健康控制器。

</details>

下一站：[多租户隔离的层次与边界](/explain/infra/tenant-isolation-boundaries/)——单卡故障能摘除后，看多租户共享集群如何在各层划清边界。

**延伸阅读。**

- [NVIDIA DCGM Health Checks](https://docs.nvidia.com/datacenter/dcgm/latest/user-guide/feature-overview.html#health-checks)：官方文档，说明 DCGM 健康检查的分级规则与监控范围。
- [Kubernetes Node Problem Detector](https://github.com/kubernetes/node-problem-detector)：官方仓库文档，说明 NPD 如何将内核与守护进程异常上报为 NodeCondition 与 Event。
