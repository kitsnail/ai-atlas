---
title: 坏卡的证据与摘卡的判决：中间隔着采集、判定与动作
description: 采集留下样本与日志，判定由规则给出等级，动作由控制面执行摘除；三段各归其主，指标正常不等于节点健康。
stage: seedling
---

一块 GPU 出了问题，最先留下的痕迹离硬件最近：卡上的测量值，以及驱动写进内核日志的那一行。而说“该摘了”的那句话，要经过节点状态与控制面的等待，离硬件最远。中间隔着三段：采集把痕迹拿到手，判定决定它够不够格，动作真正把卡或节点摘掉。三段各由谁做，是读这页要先弄清的第一件事。**坏卡的证据离硬件最近，摘卡的判决离硬件最远。**

采集由宿主机上的监控进程完成。以 NVIDIA 数据中心 GPU 管理器（DCGM，NVIDIA Data Center GPU Manager）为例，它按间隔收集每块卡的字段，样本只缓存在主机内存里，受上限约束，进程退出后就没了。驱动则在事件发生时往内核日志写一行带编号的消息。采集层的职责是把这些原始痕迹留下来，它不负责说这块卡是不是坏了。

判定把痕迹变成结论，它靠规则，不靠数字本身。DCGM 的健康检查分两级：warning 是查出问题但不阻止当前工作完成，failure 才表示工作很可能受损或中断。驱动消息要先按 `NVRM: Xid` 找全，确认卡的身份，再查 Xid 目录；目录给出的动作键，例如 `RESET_GPU`，属于租户可执行的动作，其含义要查定义，不能照名字猜。对节点而言，节点问题检测（Node Problem Detector，NPD）把日志读成 NodeCondition 或 Event，永久的问题进 NodeCondition，临时的进 Event。

<figure class="atlas-figure">
  <img src="/diagrams/infra/device-observability.svg" alt="同一句症状在痕迹、采集、判定三层各留下不同深度的证据" />
  <figcaption>图 1　越靠下越早越便宜，越靠上越接近判定。</figcaption>
</figure>

指标不等于健康判定，有三处原因。第一，样本只说明这个字段的数值，判断它异常要靠规则。原文的例子里，PCI Express（PCIe）链路的 replay 一分钟超过 8 次，报出来的等级是 Warning，不是 failure：同样的数字，等级由规则定。第二，DCGM 的 Healthy 只说明没有已启用的规则在保留数据里找到事故，它不说明每个子系统都被看过。第三，字段清单只是元数据目录，不是硬件探测，列出的字段换一块卡、一代卡或一个平台，仍可能取不到。所以“指标看着正常”不能直接推出“这块卡健康”。

摘除动作为什么不能由采集侧直接做，有两点。其一，采集侧只看见本机的痕迹，判定所需的集群上下文不在它手里；节点问题检测也只负责报告 condition，它自己不打 taint。其二，打 taint 是控制面的动作，而且带着等待：Ready 为 Unknown 或 False 超过 `NodeMonitorGracePeriod`（默认 50 秒），控制面才打上 unreachable 或 not-ready 的 taint。如果采集侧直接摘，就绕过了判定，也绕过了这段等待；这会把一次短暂的抖动当成摘除依据，这一点是本站的推断，官方没有这样写。

动作层落在控制面，查它只需要看节点的状态。NPD 写下的是 NodeCondition，控制面看的是 Ready，两者之间由哪个环节把自定义条件映射成 Ready 的翻转，本页没有写，这一环不推断。

```bash
kubectl describe node <节点名>
```

看输出里 Conditions 一段的 Ready 一行：是 Unknown、False 还是 True。Ready 仍是 True，说明节点还没有进入摘除流程，无论采集层的指标看上去多难看；Ready 为 Unknown 或 False 时，还要再看 Taints 一段有没有 unreachable 或 not-ready，它们才是控制面已经动手的证据。

**一句话复述。**证据离硬件最近，判决离硬件最远，采集留下痕迹，判定给出等级，控制面按等待打上 taint，三段各归其主。

来源：chip-to-cluster 的对应页面与正文引用的官方文档。
