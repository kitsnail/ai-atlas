---
title: 第 2 站 读路径与零拷贝
description: 盘到显存要搬三次；GPU 直连存储省掉中间那次 CPU 拷贝，省的是主机内存与 CPU，不是链路。
stage: seedling
sidebar:
  order: 2
---

**你在第 2 站。** 第 1 站把字节数定了下来，这一站跟着字节走一遍路径：从盘到显存，它们被搬了几次，每一次由谁付钱。

**三件必须记住的事。** 一是默认路径要搬三次。第一次由设备用直接内存访问（Direct Memory Access，DMA）写进内核页缓存，这是主机内存；第二次由 CPU 从页缓存拷进用户态缓冲，也就是常说的反弹缓冲区（bounce buffer）；第三次经外设组件互连总线（Peripheral Component Interconnect Express，PCIe）或 NVLink 拷进显存。三次里两次落在主机侧，一次跨越总线。二是 GPU 直连存储（GPUDirect Storage，GDS）砍掉的是中间那次 CPU 拷贝。它让设备发出的 DMA 直接把目标写成显存地址，字节不再经过用户态缓冲，页缓存也不再是必经之路——三次并成一次。省下来的是 CPU 周期和一份主机内存带宽，PCIe 那一段照付。设备侧到显存的上限仍按链路算：PCIe 第 4 代 16 通道是 16 GT/s × 16 ÷ 8 = 32 GB/s，扣掉 128b/130b 编码开销约 31.5 GB/s；一台 8 卡机若每卡要 5 GB/s，就是 8 × 5 = 40 GB/s，已经超过它，这才是多卡机器要 NVLink 或每卡独享链路的原因。三是小 IO 的瓶颈是队列深度，不是带宽。队列深度是同一时刻在途的请求数。同样 40 MB，4 KB 读一万次、1 MB 读四十次，字节相等；但前者把时间花在请求排队上，后者让链路跑满。

挂载点与驱动状态能说明你走的是哪条路：

```bash
grep -E 'nfs|lustre|beegfs|wekafs|nvidia' /proc/mounts /proc/filesystems
```

前一个文件里会列出挂载的文件系统类型与选项，网络文件系统（Network File System，NFS）常见 `rsize`、`wsize`、`nconnect`；后一个文件里出现 `nvidia-fs` 才说明 GDS 的内核侧已注册。判读只看一件事：没有 `nvidia-fs`，GDS 不可用，读静默走反弹缓冲区——慢，但不报错。

**代价与征兆。** 装了 GDS 却缺配套驱动或文件系统不支持，征兆是没有报错、只是带宽上不去，且 CPU 侧看不到压力。绕开页缓存后重复读不再免费：同一份字节第二次读仍要再搬一遍，这正是第 4 站缓存存在的理由。单流测带宽是最常见的陷阱——一条 NFS 流常远低于链路，征兆是"链路空闲、读却很慢"，要靠 `nconnect` 或多流并发才看得见真实上限。反过来，GDS 也不是免费的加速开关：它为每次读多占一个显存地址与一段固定开销，小读反而更不划算。

**容易走错的地方。** 看到 CPU 空闲就判定没有瓶颈——DMA 拷贝不计入 CPU 利用率，反弹缓冲区那一次是 CPU 干的，但等它的时候进程在睡眠。把"零拷贝"理解成"链路变宽"——它省的是主机内存带宽和 CPU 周期，PCIe 与网络照样按原速计价。以为读一次就会进页缓存——GDS 路径下没有这层缓存，重复读的账要另算。

**一句话检验：你的读路径是几手拷贝，从挂载点和驱动状态怎么看出来？** 一句话复述：盘到显存三次搬运——页缓存、用户态缓冲、显存；GDS 砍掉中间那次 CPU 拷贝，省的是主机内存与 CPU，链路一分不少。下一站换方向：这些字节写回去的时候，账怎么记。

**延伸阅读。**

- [NVIDIA GPUDirect Storage 概览（NVIDIA 厂商）](https://docs.nvidia.com/gpudirect-storage/overview-guide/index.html) —— 反弹缓冲区与 cuFile 的位置、收益边界；判断该不该上 GDS 时读 Overview 与 Intended Uses。
- [Cloud Storage FUSE 性能（Google 厂商）](https://cloud.google.com/storage/docs/cloud-storage-fuse/performance) —— 对象存储挂载后的缓存与并发行为；用对象存储当训练数据源时读这一页。
- [MLPerf Storage 基准](https://mlcommons.org/benchmarks/storage/) —— 公开的存储吞吐基准；要校准"我的带宽够不够"时读负载定义与结果表。
