---
title: 缺口链全貌：一块 GPU 从机箱到 Pod 能算
description: 训练 GPU 到 Pod 能算要依次跨过七道缺口，每道归不同组件管；最先没通的那一道，决定卡住的位置和症状。
stage: budding
sidebar:
  order: 1
---

:::note[核心结论]
一块训练 GPU 从插上机箱到 Pod 里能算，要单向跨过七道缺口：**可见 → 上报 → 记账 → 分配 → 接线 → 地址 → 回包路由**。前一道不通后一道不现身，排障只找第一道断点。
:::

## 七道缺口单向串联，前一道不通后一道不现身

整条链路没有捷径，每道只解决一件事，交棒给下一个组件：

```text
节点算力侧：[1.设备可见] 驱动/GPU Operator → [2.上报] 设备插件/kubelet
         → [3.记账] 调度器              → [4.分配] kubelet/Allocate
计算网络侧：→ [5.接线] Multus/NAD/CNI   → [6.地址] IPAM
         → [7.回包路由] 策略路由（每块网卡独立路由表）
```

节点侧前两道先把卡变成可调度容量：驱动和 GPU Operator（自动安装并维护驱动与运行时的控制器）让系统认出卡；设备插件（device plugin）以 DaemonSet 向 kubelet 注册并持续上报数量与健康，写入节点 `allocatable`。

资源名如 `nvidia.com/gpu` 这类扩展资源（extended resource）只在这里诞生。随后调度器按整数 `requests` 记账预留，不共享也不超卖；调度通过后，kubelet 调用插件的 `Allocate` 下发环境变量、设备节点与挂载凭证。

## 算力四道定凭证，网络三道管计算网卡直通

拿到设备凭证的 Pod 仍没有高速训练网络。大规模集合通信依赖远程直接内存访问（Remote Direct Memory Access，RDMA）直通计算网卡，每块 GPU 配一条 rail，网卡可切出多个虚拟网卡（虚拟功能，Virtual Function，VF）。

网络三道全落在这块计算网卡上，与算力四道合起来构成完整排障矩阵：

| 缺口 | 责任组件与作用 | 限制与约束 | 线上失效信号 |
| --- | --- | --- | --- |
| **1. 设备可见** | 驱动 / GPU Operator 让系统认出硬件 | 驱动未就绪后续全部停摆 | 节点无设备文件，插件无卡可报 |
| **2. 上报** | 设备插件向 kubelet 报数写入 `allocatable` | 资源名与健康态均由插件决定 | `allocatable` 缺资源名 |
| **3. 记账** | 调度器按整数 `requests` 预留 | 扩展资源不可共享、不可超卖 | Pod 停在 Pending，事件报 `Insufficient` |
| **4. 分配** | kubelet 调 `Allocate` 交出设备凭证 | 此时仅拿到卡凭证，尚无计算网络 | 容器创建阶段报错失败 |
| **5. 接线** | Multus（多网络 CNI 插件）按网络附加定义（NAD）查设备交 CNI | 依赖前步已分到的 VF 设备 | 容器起不来，报 `VF pci addr is required` |
| **6. 地址** | IP 地址管理（IPAM）从指定网段发 IP | 有接口无地址仍无法通信 | 网卡无 IP，验收期通信失败 |
| **7. 回包路由** | 策略路由按源地址分表，每块网卡一张表 | Pod 的 `main` 表放不下两条默认路由 | 回包走错网卡，验收期才暴露 |

前五道一断就在启动期直接报错，第六、七道往往拖到网络验收阶段才完整暴露。

七道全通后仍可能静默降级，例如网卡地址索引取错、GPU 与 VF 错位，这类问题不卡在某一道，需留到验收关排查。

## 先查节点 allocatable，一刀切开上报与记账

排查不必先猜组件，用只读命令先验第二道上报是否打通：

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
```

输出为 JSON 对象，形如 `{"cpu":"64","memory":"512Gi","nvidia.com/gpu":"8"}`（示例值）。判读分两支：

- **缺目标资源名**：断在第二道，回查驱动、GPU Operator 与设备插件，不要调调度器。
- **有资源名却 Pending 且事件写 `Insufficient`**：上报已通，断在第三道记账，查整数配额与剩余余量。

:::caution[三个最容易踩的断点误判]
- **Pod 一直 Pending 就去调调度器参数** → 先看 `allocatable` 有没有资源名；没报上来时调度器根本看不见卡。
- **容器创建失败却去查驱动是否装好** → 驱动与上报已过关，应查第四道 `Allocate` 或第五道 Multus 接线（如 `VF pci addr is required`）。
- **Pod 跑起来就认为七道全通** → 第六道 IPAM、第七道策略路由以及 GPU 与 VF 错位，常在验收期才以丢包或降级显现。
:::

**一句话复述。** 驱动见卡，插件报数，调度器记账，kubelet 交凭证，Multus 接网口，IPAM 发地址，策略路由管回包。

**自检：Pod 一直处于 Pending，查节点 `allocatable` 发现没有 `nvidia.com/gpu` 键，应该先查调度器还是设备插件？**

<details>
<summary>核对思路</summary>

先查设备插件（及底层驱动 / GPU Operator）。资源名未进入 `allocatable` 说明链断在第二道上报，调度器看不到该资源，排查调度器没有意义。

</details>

下一站：[加速器怎样从节点走到 Pod](/explain/cluster/accelerator-access/)——拆解节点侧发现、报数、分配、放进容器四步接入细节。

**延伸阅读。**

- [Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)
- [NVIDIA GPU Operator 文档](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/index.html)
