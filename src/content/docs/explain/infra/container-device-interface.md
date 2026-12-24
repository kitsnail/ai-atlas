---
title: 容器设备接口是什么：运行时怎样把一个设备名变成容器里的东西
description: 设备名本身打不开任何东西；容器设备接口（CDI）让运行时按名查一份描述文件，把节点、挂载与环境变量合进容器配置。
stage: seedling
sidebar:
  order: 3
---

走 CDI 路径时，设备插件在分配响应里只交出一串设备名，名字本身打不开任何东西。容器里要能打开的 `/dev` 节点、要挂进去的驱动库、要设的环境变量，都得有人写进容器配置。谁来写、按什么规则写，决定了厂商要维护几套注入代码。容器设备接口（Container Device Interface，CDI）的主线是：运行时只拿到一个设备名，靠一份描述文件把它换成容器里的设备节点与挂载，注入因此从「插件自己塞」变成「按描述装」。

不写描述文件，名字就没有对应的内容。运行时按名字去 spec 目录找文件，找不到就该报错，而不是猜一个默认值，于是容器建不起来。注入的内容也没有第二个来源：要把设备节点挂进去，只能靠这份文件，或者改走下文的回退路径。

决定容器看到什么的是文件里的 `containerEdits`，它分两层。设备级的 `containerEdits` 只在请求这一条设备时才合并进容器配置；容器级的只要请求文件里任一条设备就合并，不区分是哪一条。`deviceNodes` 决定容器里出现哪些 `/dev` 节点，`mounts` 决定挂哪些宿主路径，`env` 决定设哪些环境变量。`cdiVersion` 标明按哪版规范写，`kind` 形如 `vendor.com/class`，与每条设备的 `name` 拼成全限定设备名，运行时正是按这个名字去查文件。

名字要送到运行时，靠三段。插件在 `AllocateResponse` 的 `cdi_devices` 里写全限定名；kubelet 在创建容器时通过 CRI（容器运行时接口）字段 `cdi_devices`（Go 结构字段 `CDIDevices`）交给运行时（注解仅是早期未开 CRI 支持时的兼容旁路）；运行时收到后按名去 spec 目录查文件并合并容器配置。kubelet 侧的特性门控 `DevicePluginCDIDevices` 在 Kubernetes v1.29 进入 Beta 并默认开启，v1.31 正式 GA。运行时侧仍需开启 CDI 开关，spec 目录按配置而定。只读检查节点上的 spec 目录与 containerd 开关：

```bash
ls /etc/cdi /var/run/cdi
containerd config dump | grep enable_cdi
```

目录里要有对应厂商的文件，`enable_cdi` 必须为 `true`。目录缺文件时，规范要求运行时报错；containerd 未开启 `enable_cdi` 却收到 CDI 请求时，同样会直接报错并拒绝创建容器。这里只查了常见路径，换了配置的节点以实际 spec 目录为准。

设备插件与 CDI 的分工因此清楚：插件负责发现并准备设备，交出名字；CDI 负责把名字翻译成容器配置。插件不再为每种运行时写一套注入代码，换来的代价是运行时得支持 CDI，门控得开，名字与文件必须对得上。运行时不走这条路时，分配响应里的 `envs`、`mounts`、`devices` 三个字段仍能直接带变量、挂载与节点，不读文件，这就是回退。两条路的差别，只在注入规则是散在插件代码里，还是集中在一份文件里。

<figure class="atlas-figure">
  <img src="/diagrams/infra/container-device-interface.svg" alt="设备插件 AllocateResponse 处分成走 CDI 传设备名与直接传 envs/mounts/devices 两条路" />
  <figcaption>图 1　分岔点在设备插件的 AllocateResponse：传 CDI 设备名，或直接传注入项。</figcaption>
</figure>

**一句话复述。** 插件在 AllocateResponse 里交出设备名，kubelet 经 CRI 字段转交运行时，运行时按名读 CDI 文件合进容器配置；走回退路径时，插件直接传环境变量、挂载与设备节点。

**延伸阅读。**

- [CNCF Container Device Interface (CDI) Specification](https://github.com/cncf-tags/container-device-interface/blob/main/SPEC.md)：CDI 规范原文，定义全限定设备名、`containerEdits` 结构与运行时查找规则。
- [Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)：Kubernetes 官方文档，说明 `DevicePluginCDIDevices` 与设备插件响应格式。
