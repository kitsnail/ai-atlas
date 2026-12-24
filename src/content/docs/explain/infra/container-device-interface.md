---
title: 容器设备接口是什么：运行时怎样把一个设备名变成容器里的东西
description: 设备名本身打不开任何东西；容器设备接口（CDI）让运行时按名查一份描述文件，把节点、挂载与环境变量合进容器配置。
stage: budding
sidebar:
  order: 3
---

:::note[核心结论]
容器设备接口（CDI）把硬件注入从「插件硬编码」改成「按描述文件装配」：插件在 `AllocateResponse` 里只交设备名，运行时按名查 spec 文件合进容器配置。
:::

<figure class="atlas-figure">
  <img src="/diagrams/infra/container-device-interface.svg" alt="设备插件 AllocateResponse 处分成走 CDI 传设备名与直接传 envs/mounts/devices 两条路" />
  <figcaption>图 1　分岔点在设备插件的 AllocateResponse：传 CDI 设备名，或直接传注入项。</figcaption>
</figure>

## CDI 用三段接力把设备名翻译成容器配置

走 CDI 路径时，设备名本身打不开任何设备，必须经三段传递并由运行时查表展开：

```text
1. 插件返回：AllocateResponse 的 cdi_devices 字段填入全限定设备名（<kind>=<name>）
2. kubelet 转交：建容器时经 CRI 字段 cdi_devices（Go 字段 CDIDevices）传给运行时
3. 运行时装配：按全限定名去 spec 目录查描述文件，合并 containerEdits 到容器配置
```

kubelet 侧特性门控 `DevicePluginCDIDevices` 在 Kubernetes v1.29 进入 Beta 并默认开启，v1.31 正式 GA（早期注解仅为未开 CRI 时的兼容旁路）。

## 描述文件里的 containerEdits 分两层决定容器看见什么

CDI 文件用 `cdiVersion` 声明规范版本，以 `kind`（形如 `vendor.com/class`）拼每条设备的 `name` 组成全限定设备名。

真正决定容器配置的字段是 `containerEdits`，分为设备级与容器级两层：设备级仅在请求该条设备时合并，容器级只要请求文件里任一条设备就会合并。

具体注入项由 `deviceNodes`（`/dev` 节点）、`mounts`（宿主机驱动库等路径）和 `env`（环境变量）组成；运行时找不到对应文件时必须直接报错，不能猜默认值。

## 走 CDI 还是直接注入，差别在规则放文件还是放插件代码

设备插件只管发现与准备设备，CDI 负责把名字翻译成容器配置，厂商因此不必为每种运行时重写注入代码。不走 CDI 时，插件仍可通过 `AllocateResponse` 的 `envs`、`mounts`、`devices` 直接回退注入：

| 机制 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **CDI spec 文件** | 集中声明 `deviceNodes`、`mounts` 与 `env` | 节点必须预先生成并同步对应厂商 spec | 找不到文件，容器创建直接报错 |
| **CRI `cdi_devices` 传递** | kubelet 将全限定设备名标准透传给运行时 | 依赖 `DevicePluginCDIDevices`（v1.31 GA） | 老集群未开支持时请求退化或被忽略 |
| **运行时 CDI 开关** | containerd 等按名解析并合并 `containerEdits` | 需在运行时配置显式启用 `enable_cdi` | 未开开关却收到 CDI 请求，拒绝建容器 |
| **传统直传回退路径** | 插件直接返回 `envs`/`mounts`/`devices` | 注入规则散落在各插件代码中，难复用 | 换运行时或升级驱动挂载项需改插件代码 |

## 排障先查节点 spec 目录与 containerd 的 CDI 开关

在目标节点执行两条只读命令，确认描述文件与运行时开关均已就位（换了配置的节点以实际 spec 目录为准）：

```bash
ls /etc/cdi /var/run/cdi
containerd config dump | grep enable_cdi
```

第一条应看到对应厂商生成的 CDI 描述文件；第二条输出中的 `enable_cdi` 必须为 `true`。缺文件或开关为 `false` 时，运行时收到 CDI 请求都会直接拒绝创建容器。

:::caution[三个最容易踩的 CDI 排障误判]
- **以为插件返回了设备名容器就能直接用** → 名字本身打不开任何东西，节点 spec 目录缺文件时运行时直接报错建不起容器。
- **看到集群版本高于 v1.31 就以为 CDI 自动生效** → v1.31 只代表 kubelet 侧 GA，节点上的 containerd 仍需确认 `enable_cdi = true`。
- **把 CDI 当成替代设备插件的新框架** → 二者是分工关系：插件管发现与分配并交出名字，CDI 只负责把名字翻译成容器配置。
:::

**一句话复述。** 插件在 AllocateResponse 里交出设备名，kubelet 经 CRI 字段转交运行时，运行时按名读 CDI 文件合进容器配置；走回退路径时，插件直接传环境变量、挂载与设备节点。

**自检：Kubernetes v1.31 节点上设备插件已返回 `cdi_devices`，但容器创建直接报错失败，排查节点时优先检查哪两项？**

<details>
<summary>核对思路</summary>

v1.31 已默认 GA kubelet 侧门控，优先用只读命令查两项：一是 `/etc/cdi` 与 `/var/run/cdi`（或实际配置的 spec 目录）是否存在对应厂商文件且全限定名匹配；二是 `containerd config dump | grep enable_cdi` 是否为 `true`。

</details>

下一站：[动态资源分配（DRA）](/explain/infra/dynamic-resource-allocation/)——看 Kubernetes 如何把申请从「要几块」改成「要什么样的设备」，再经 CDI 挂载。

**延伸阅读。**

- [CNCF Container Device Interface (CDI) Specification](https://github.com/cncf-tags/container-device-interface/blob/main/SPEC.md)：CDI 规范原文，定义全限定设备名、`containerEdits` 结构与运行时查找规则。
- [Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)：Kubernetes 官方文档，说明 `DevicePluginCDIDevices` 与设备插件响应格式。
