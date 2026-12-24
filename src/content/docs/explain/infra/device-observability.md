---
title: 坏卡的证据与摘卡的判决：中间隔着采集、判定与动作
description: 采集留下样本与日志，判定由规则给出等级，动作由控制面执行摘除；三段各归其主，指标正常不等于节点健康。
stage: seedling
sidebar:
  order: 6
---

一块 GPU 出了问题，最先留下的痕迹离硬件最近：卡上的测量值，以及驱动写进内核日志的那一行。而说“该摘了”的那句话，要经过节点状态与控制面的等待，离硬件最远。中间隔着三段：采集把痕迹拿到手，判定决定它够不够格，动作真正把卡或节点摘掉。三段各由谁做，是读这页要先弄清的第一件事。**坏卡的证据离硬件最近，摘卡的判决离硬件最远。**

采集由宿主机上的监控进程完成。以 NVIDIA 数据中心 GPU 管理器（DCGM，NVIDIA Data Center GPU Manager）为例，它按间隔收集每块卡的字段，样本只缓存在主机内存里，受上限约束，进程退出后就没了。驱动则在事件发生时往内核日志写一行带编号的消息。采集层的职责是把这些原始痕迹留下来，它不负责说这块卡是不是坏了。

判定把痕迹变成结论，它靠规则，不靠数字本身。DCGM 的健康检查分两级：warning 是查出问题但不阻止当前工作完成，failure 才表示工作很可能受损或中断。驱动消息要先按 `NVRM: Xid` 找全，确认卡的身份，再查 Xid 目录；目录给出的动作键，例如 `RESET_GPU`，属于租户可执行的动作，其含义要查定义，不能照名字猜。对节点而言，节点问题检测（Node Problem Detector，NPD）把日志读成 NodeCondition 或 Event，永久的问题进 NodeCondition，临时的进 Event。

<figure class="atlas-figure">
  <img src="/diagrams/infra/device-observability.svg" alt="信号、判定、动作三层自下而上衔接：从 Xid 与指标到规则告警，再到设备插件标不健康或控制器打污点" />
  <figcaption>图 1　信号、判定、动作三层各归其主：越靠下越早，越靠上影响面越大。</figcaption>
</figure>

指标不等于健康判定，有三处原因。第一，样本只说明数值，是否异常由规则定：例如 PCIe 链路 replay 一分钟超过 8 次，DCGM 报的是 Warning 而非 failure。第二，DCGM 的 Healthy 只表示已启用规则在保留窗口内未发现事故，不代表所有子系统都已覆盖。第三，字段清单只是元数据目录，换一代卡或平台仍可能取不到值。因此“指标看着正常”不能直接推出“卡健康”。

摘除动作不该由采集侧直接执行，原因有二：采集侧只看见本机痕迹，缺少集群级调度与作业上下文；而且故障摘除需要明确的控制面闭环。需要注意：**NPD 写入的自定义 NodeCondition 不会把节点 `Ready` 翻成 `False`，更不会触发 `NodeMonitorGracePeriod`（默认 50 秒）**。真正的 GPU 故障摘除靠两条路径：一是 Device Plugin 健康检查将坏卡标为 `Unhealthy`，使 kubelet 扣减 `Node.status.allocatable` 阻止新任务落到坏卡上；二是由独立健康控制器读取条件或指标后给节点打 Taint、驱逐受影响作业。

排查时把宿主机信号层与集群控制面两头对照看：

```bash
dmesg -T | grep -i xid
kubectl describe node <节点名>
```

第一条在宿主机内核日志里确认有无 `NVRM: Xid` 硬件错误；第二条在控制面核对 `Conditions`（含 NPD 自定义条件）、`Allocatable` 中 GPU 数量是否扣减，以及 `Taints` 是否已由健康控制器打上隔离污点。

**一句话复述。** 信号离硬件最近，动作离硬件最远：采集留痕迹，规则给判定，Device Plugin 扣减 allocatable 或健康控制器打污点完成摘除。

**延伸阅读。**

- [NVIDIA DCGM Health Checks](https://docs.nvidia.com/datacenter/dcgm/latest/user-guide/feature-overview.html#health-checks)：官方文档，说明 DCGM 健康检查的分级规则与监控范围。
- [Kubernetes Node Problem Detector](https://github.com/kubernetes/node-problem-detector)：官方仓库文档，说明 NPD 如何将内核与守护进程异常上报为 NodeCondition 与 Event。
