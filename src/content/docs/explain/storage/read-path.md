---
title: 第 2 站 读路径与零拷贝
description: 盘到显存要搬三次；GPU 直连存储省掉中间那次 CPU 拷贝，省的是主机内存与 CPU，不是链路。
stage: seedling
sidebar:
  order: 2
---

**你在哪。** 第 2 站，第 1 站把字节数定了下来，这一站跟着字节走一遍路径：从盘到显存，它们被搬了几次，每一次由谁付钱。

<figure class="atlas-figure">
  <img src="/diagrams/storage/read-path.svg" alt="常规三跳读路径与 GPUDirect Storage 直达路径对比" />
  <figcaption>图 1　常规三跳读路径与 GPUDirect Storage 直达路径对比。</figcaption>
</figure>

**三件必须记住的事。** 一是默认路径要搬三次。第一次由设备用直接内存访问（Direct Memory Access，DMA）写进内核页缓存，这是主机内存；第二次由 CPU 从页缓存拷进 DataLoader 用户态缓冲（反弹缓冲区），调用 `cudaMemcpy` 时分页内存还需经主机锁页内存（pinned memory）中转；第三次经外设组件互连总线（PCIe）拷进显存。三次里两次落在主机侧，一次跨越总线。二是 GPU 直连存储（GPUDirect Storage，GDS）砍掉的是中间那次 CPU 拷贝。它让 NVMe 或 RDMA 网卡经同一 PCIe Switch 通过 DMA 直写 GPU BAR 显存，绕过页缓存与用户态缓冲，三次并成一次。省下的是 CPU 周期与主机内存带宽，PCIe 带宽照付。PCIe 4.0 ×16 扣除 128b/130b 编码约 31.5 GB/s；注意 NVLink 只用于 GPU 之间互连，不走存储读取——8 卡服务器要喂饱每卡，靠的是每组 GPU 配独立 PCIe Switch 就近挂 NVMe 或 RDMA 网卡，避免跨 CPU Root Complex 争抢。三是小 IO 的瓶颈是队列深度，不是带宽。同样 40 MB，4 KB 读一万次把时间花在排队上，1 MB 读四十次才能跑满链路。

挂载点与驱动状态能说明你走的是哪条路：

```bash
grep -E 'nfs|lustre|beegfs|wekafs' /proc/mounts
lsmod | grep nvidia_fs
```

第一条列出挂载的文件系统类型与选项，NFS 常见 `rsize`、`wsize`、`nconnect`；第二条查 GDS 内核模块 `nvidia_fs`（它不会出现在 `/proc/filesystems` 或 `/proc/mounts`），必要时配合 `/usr/local/cuda/gds/tools/gdscheck -p` 复核。判读只看一件事：没有 `nvidia_fs`，GDS 不可用，读静默退回主机内存——慢，但不报错。

**代价与征兆。** 装了 GDS 却缺配套驱动或文件系统不支持，征兆是没有报错、只是带宽上不去，且 CPU 侧看不到压力。绕开页缓存后重复读不再免费：同一份字节第二次读仍要再搬一遍，这正是第 4 站缓存存在的理由。单流测带宽是最常见的陷阱——一条 NFS 流常远低于链路，征兆是"链路空闲、读却很慢"，要靠 `nconnect` 或多流并发才看得见真实上限。反过来，GDS 也不是免费的加速开关：它为每次读多占一个显存地址与一段固定开销，小读反而更不划算。

**容易走错的地方。** 看到 CPU 空闲就判定没有瓶颈——DMA 拷贝不计入 CPU 利用率，反弹缓冲区那一次是 CPU 干的，但等它的时候进程在睡眠。把"零拷贝"理解成"链路变宽"——它省的是主机内存带宽和 CPU 周期，PCIe 与网络照样按原速计价。以为读一次就会进页缓存——GDS 路径下没有这层缓存，重复读的账要另算。

**一句话检验：你的读路径是几手拷贝，从挂载点和驱动状态怎么看出来？** 一句话复述：盘到显存三次搬运——页缓存、用户态缓冲、显存；GDS 砍掉中间那次 CPU 拷贝，省的是主机内存与 CPU，链路一分不少。下一站换方向：这些字节写回去的时候，账怎么记。

**延伸阅读。**

- [NVIDIA GPUDirect Storage 概览（NVIDIA 厂商）](https://docs.nvidia.com/gpudirect-storage/overview-guide/index.html) —— 反弹缓冲区与 cuFile 的位置、收益边界；判断该不该上 GDS 时读 Overview 与 Intended Uses。
- [Cloud Storage FUSE 性能（Google 厂商）](https://cloud.google.com/storage/docs/cloud-storage-fuse/performance) —— 对象存储挂载后的缓存与并发行为；用对象存储当训练数据源时读这一页。
- [MLPerf Storage 基准](https://mlcommons.org/benchmarks/storage/) —— 公开的存储吞吐基准；要校准"我的带宽够不够"时读负载定义与结果表。
