---
title: 第 2 站 读路径与零拷贝
description: 盘到显存要搬三次；GPU 直连存储省掉中间那次 CPU 拷贝，省的是主机内存与 CPU，不是链路。
stage: budding
sidebar:
  order: 2
---

:::note[核心结论]
常规路径把字节从盘搬进显存要过三手：页缓存、用户态缓冲、显存。**GPUDirect Storage（GDS）把三跳并成一跳，省的是主机内存带宽与 CPU 周期，PCIe 与网络链路一分不少。**
:::

<figure class="atlas-figure">
  <img src="/diagrams/storage/read-path.svg" alt="常规三跳读路径与 GPUDirect Storage 直达路径对比" />
  <figcaption>图 1　常规三跳读路径与 GPUDirect Storage 直达路径对比。</figcaption>
</figure>

## 常规读路径过三手，GDS 砍掉中间 CPU 拷贝但不加宽链路

默认读路径里，数据先经直接内存访问（DMA）写进内核页缓存，再由 CPU 拷进 DataLoader 用户态反弹缓冲区（`cudaMemcpy` 遇分页内存还需经主机锁页内存 pinned memory 中转），最后经 PCIe 拷入显存。

GPU 直连存储（GPUDirect Storage，GDS）让 NVMe 或 RDMA 网卡经同一 PCIe Switch 用 DMA 直写 GPU BAR 显存，绕过页缓存与用户态缓冲。但 PCIe 带宽照付，NVLink 也只做 GPU 间互连、不走存储读取：

```text
PCIe 4.0 ×16 净带宽 ≈ 31.5 GB/s（扣除 128b/130b 编码）
8 卡喂饱拓扑       ：每组 GPU 经独立 PCIe Switch 就近挂 NVMe 或 RDMA，避免跨 CPU Root Complex 争抢
小 IO 队列瓶颈     ：搬 40 MB，4 KB × 10 000 次全耗在排队；1 MB × 40 次才能跑满链路
```

## 查挂载点与 nvidia_fs 模块，确认自己有没有静默回退

挂载选项与内核模块直接决定实际走的哪条路径：

```bash
grep -E 'nfs|lustre|beegfs|wekafs' /proc/mounts
lsmod | grep nvidia_fs
```

第一条列出文件系统类型与挂载参数（NFS 重点看 `rsize`、`wsize`、`nconnect`）；第二条查 GDS 模块 `nvidia_fs`（不会出现在 `/proc/filesystems` 或 `/proc/mounts`），必要时用 `/usr/local/cuda/gds/tools/gdscheck -p` 复核。

判读只盯一件事：没有 `nvidia_fs` 时 GDS 不可用，读取会静默退回主机内存——变慢，但不报任何错。

## 每条读路径都有代价，按 IO 大小与复用需求取舍

绕开页缓存意味着重复读不再免费，小读场景下 GDS 的固定开销反而拖后腿；单流测试也常被连接数限制误导：

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **常规三跳（页缓存 + 锁页内存）** | 兼容所有文件系统，重复读可复用页缓存 | 占两份主机内存带宽与 CPU 拷贝 | 主机内存带宽吃紧、进程等拷贝睡眠 |
| **GPUDirect Storage（GDS）** | 三跳并一跳，省主机内存带宽与 CPU | 无页缓存复用；每次读占显存地址与固定开销，小读不划算 | 缺 `nvidia_fs` 或驱动不匹配时静默回退，无报错但带宽低 |
| **多流并发（`nconnect` / 多 worker）** | 填满队列深度，逼近链路真实上限 | 增加连接状态与内存缓冲占用 | 单流测速时链路空闲、读吞吐远低于硬件上限 |
| **同 Switch 就近挂 NVMe/RDMA** | 避开跨 CPU Root Complex 争抢 | 依赖机箱与 PCIe 拓扑规划 | 多卡并发读时带宽随卡数增加出现断崖下跌 |

:::caution[三个最容易踩的读路径误判]
- **看到 CPU 空闲就判定没有瓶颈** → DMA 不计入 CPU 利用率，反弹缓冲区拷贝时进程也在睡眠等待。
- **把「零拷贝」理解成「链路变宽」** → GDS 省的是主机内存带宽与 CPU 周期，PCIe 与网络照原速计价。
- **以为读一次就会进页缓存** → GDS 绕过了页缓存，同一份字节重复读仍要再搬一遍，需靠[第 4 站](/explain/storage/caching/)缓存兜底。
:::

**一句话复述。** 盘到显存三次搬运——页缓存、用户态缓冲、显存；GDS 砍掉中间那次 CPU 拷贝，省的是主机内存与 CPU，链路一分不少。

**自检：装了 GDS 但吞吐上不去且没有任何报错，怎么在十秒内判断是不是静默回退到了主机内存？**

<details>
<summary>核对思路</summary>

先跑 `lsmod | grep nvidia_fs` 看内核模块是否加载，再用 `/usr/local/cuda/gds/tools/gdscheck -p` 核对文件系统与驱动支持；若模块缺失或文件系统不支持，读请求已静默回退到常规三跳路径。

</details>

下一站：[第 3 站 写路径与写放大](/explain/storage/checkpoint/)——换个方向，看这些字节写回去的时候账怎么记。

**延伸阅读。**

- [NVIDIA GPUDirect Storage 概览（NVIDIA 厂商）](https://docs.nvidia.com/gpudirect-storage/overview-guide/index.html) —— 反弹缓冲区与 cuFile 的位置、收益边界；判断该不该上 GDS 时读 Overview 与 Intended Uses。
- [Cloud Storage FUSE 性能（Google 厂商）](https://cloud.google.com/storage/docs/cloud-storage-fuse/performance) —— 对象存储挂载后的缓存与并发行为；用对象存储当训练数据源时读这一页。
- [MLPerf Storage 基准](https://mlcommons.org/benchmarks/storage/) —— 公开的存储吞吐基准；要校准「我的带宽够不够」时读负载定义与结果表。
