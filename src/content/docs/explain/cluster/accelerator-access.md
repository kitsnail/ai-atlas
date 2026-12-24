---
title: 加速器怎样从节点走到 Pod：四步接入
description: 设备要经过发现、报数、分配、放进容器四步才能被 Pod 申请到；前两步决定集群看得见几块，后两步决定容器用得上哪一块。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
加速器从插上节点到容器可用，必经**发现 → 报数 → 分配 → 放进容器**四步：前两步决定集群「看得见有几块」，后两步决定容器「摸得着哪一块」。
:::

## 四步链路分两段：先让集群看见，再让容器摸到

从物理设备到容器内可用节点，控制权依次经过四层组件：

```text
看得见（容量侧）：[1.发现] 驱动 + NFD/GFD 打节点标签
               → [2.报数] 设备插件向 kubelet 注册 → 写入 allocatable
摸得着（运行侧）：→ [3.分配] kubelet 调插件 Allocate 挑出具体一块
               → [4.放进容器] 容器运行时按 CDI 规范把描述落成真实设备
```

第一步「发现」分两层。底层由管理员或 GPU Operator 装好驱动让硬件可用；上层由节点特征发现（Node Feature Discovery，NFD）与 GPU 特征发现（GPU Feature Discovery，GFD）把硬件特征写成节点标签，供 Pod 用 `nodeSelector` 选节点。

第二步「报数」决定资源名从哪来。设备插件（device plugin）在节点上向 kubelet 注册并携带「厂商域名/资源类型」格式的名字（如 `nvidia.com/gpu`），kubelet 将其写入节点可分配资源（`allocatable`），作为扩展资源（extended resource）交由调度器识别（细节见[扩展资源](/explain/infra/what-is-extended-resource/)）。

## 分配只交描述，运行时按 CDI 把设备落进容器

调度器按 `allocatable` 选定节点后，接入进入后两步。四步分工与故障表现一目了然：

| 步骤 | 作用 | 代价与限制 | 线上失效信号 |
| --- | --- | --- | --- |
| **1. 发现** | 驱动识别硬件，NFD/GFD 写节点标签 | 标签只说有没有，不管数量与健康 | `nodeSelector` 选不到节点或底层无卡 |
| **2. 报数** | 设备插件注册资源名并上报 `allocatable` | 按整数计数，不能小数或超卖 | `allocatable` 缺资源名，调度器看不见 |
| **3. 分配** | kubelet 调 `Allocate` 挑出具体设备并交出描述 | 独占分配，仅交付凭证尚未进容器 | 容器创建阶段报错，而非停在 Pending |
| **4. 放进容器** | 运行时依 CDI 文件将描述落为真实设备 | 各运行时接入方式异构，依赖 CDI 统一 | 分配已成功但容器起不来，或启动后无卡 |

第三步结束时，插件交出的只是设备节点路径与环境变量等描述，设备尚未出现在容器里。

第四步由容器运行时完成落地。容器设备接口（Container Device Interface，CDI）用约定目录下的 JSON 或 YAML 文件统一描述设备，省去为每种运行时重写插件的成本；NVIDIA GPU Operator 自 v25.10.0 起默认用 CDI 启用 GPU。

这条设备插件链路的固有代价是**整数与独占**：分给一个容器就不能再给第二个。若要按比例切分或多人共享，需改走动态资源分配（Dynamic Resource Allocation，DRA）路径，本页不展开。

## 同查 allocatable 与节点标签，立刻区分容量和选点

用两条只读命令现场核验「资源名由插件报出，调度器只看 `allocatable`」：

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
kubectl get node <节点名> --show-labels
```

第一条返回 JSON 对象，第二条返回节点标签列表。按两条结果交叉判读：

- **`allocatable` 有资源名**：第一、二步已完成；若仍起不来，顺查第三步分配与第四步 CDI 运行时落地。
- **`allocatable` 缺资源名但标签有 GPU 型号**：NFD/GFD 正常，问题卡在驱动或设备插件报数，改 Pod 配置无效。

:::caution[三个最容易踩的接入误判]
- **有 GFD 节点标签就能调度 GPU** → 标签只供 `nodeSelector` 选机器，不表示可分配数量与健康状态，调度器只认 `allocatable`。
- **Pod 里的资源名可以按习惯随便写** → 资源名由设备插件注册时声明，必须与 `allocatable` 中的键完全一致。
- **分配接口成功就等于容器里能看到卡** → `Allocate` 只交出设备描述，缺第四步运行时（如 CDI）落实时，容器仍起不来或见不到设备。
:::

**一句话复述。** 节点认出设备，插件报出名字，分配挑出具体一块，运行时把它放进容器。

**自检：Pod 报错停在容器创建阶段，而不是停在 Pending，问题大概率落在四步中的哪两步？**

<details>
<summary>核对思路</summary>

落在第三步（分配）或第四步（放进容器）。Pod 已离开 Pending 说明前两步上报与调度器选点均已通过，应查设备插件 `Allocate` 日志与容器运行时 CDI 配置。

</details>

下一站：[调度器为什么要为训练任务补四处](/explain/cluster/scheduling-gaps/)——单卡能进容器后，看成组训练为什么还缺配额、排队、成组与抢占。

**延伸阅读。**

- [Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)
- [NVIDIA GPU Operator CDI 支持](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/cdi.html)
