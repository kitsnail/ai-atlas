---
title: 第 4 站 数据与存储
description: GPU 空转而硬件全绿，几乎总是数据管线或存储带宽；利用率呈锯齿就是饥饿的指纹。
stage: budding
sidebar:
  order: 4
---

:::note[核心结论]
算力与通信都够用却周期性空转，几乎总是数据管线或存储带宽掉队。读取、解码、切词、打包四段任一堵住，GPU 就会饿出锯齿状利用率；带宽要算，不要猜。
:::

<figure class="atlas-figure">
  <img src="/diagrams/training/data-pipeline.svg" alt="训练样本送入 GPU 前的四段供给管线：读取、解码、切词 Tokenize、序列打包，任一段断供都会导致 GPU 锯齿空转" />
  <figcaption>图 1　一个 batch 到 GPU 之前要过的四段供给管线及瓶颈归属。</figcaption>
</figure>

## 四段供给管线任一跟不上就会饿卡，10 GB/s 持续读必须靠分片并发

一个 batch 进 GPU 前要过**读取、解码、按批切词（Tokenize）、打包与拼接**四段。切词属纯 CPU 活，放进训练循环必堵，应在预处理跑完并落成 token id 分片。

存储带宽不是拍脑袋估的，而是按吞吐反算出来的：

```text
所需持续读带宽 = 单 epoch 数据量 ÷ epoch 时长
反算示例      = 500 卡 × 20 MB/s = 10,000 MB/s（10 GB/s）持续读
```

随机小文件永远读不出顺序带宽，必须先打成大分片；单条读流也远撑不住 `10 GB/s`，得靠多流并发或本地缓存兜底。

## 现场看十秒利用率时间序列，锯齿就是饥饿的指纹

喂不上的指纹很稳定：硬件全绿、显存正常、网络未打满，而 GPU 利用率周期性掉到 0 或长期趴在低位。抓十秒实时采样即可定性：

```bash
nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader -l 1
```

每秒输出一行百分比（看完按 `Ctrl-C` 退出）。数值在峰值与接近 `0%` 之间来回跳，就是数据饥饿；连续十几行稳在同一高位，才说明卡真在算。

## 预取、本地缓存与流式读取各有代价，线上看失效信号定位

| 手段 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **多进程预取** | 把 CPU 活藏到 GPU 计算背后 | 吃 CPU 核数、内存与进程间拷贝 | worker 加多反变慢，或内存吃爆 |
| **预打包分片与本地缓存** | 随机读转顺序读，稳住带宽 | 额外存储与缓存失效维护 | 命中率低，网络读满而 GPU 仍饿 |
| **流式边读边算** | 省去大体积本地存储 | 网络抖动直接传导为 step 抖动 | 长尾拉高总耗时，p99 远超中位数 |

:::caution[四个容易踩的数据管线误判]
- **利用率低就加卡** → 加卡只会放大喂食缺口，让数据管线饿得更厉害。
- **把切词放进训练循环** → 纯 CPU 切词必堵训练，应在预处理落盘 token id，训练只读结果。
- **用平均利用率下判断** → 平均 70% 往往是七成跑满、三成掉零，平均值会抹平锯齿。
- **忽略 padding 吃算力** → 填充 token 不算 loss 但照走前向与反向；平均长度是最长一半时，白白浪费一半算力。
:::

**一句话复述。** 读取、解码、切词、打包四段轮流堵，持续读带宽要算不要猜，利用率锯齿就是饥饿的指纹。

**自检：GPU 利用率忽高忽低、显存和网络都正常，你先查哪一段，用什么证据？**

<details>
<summary>核对思路</summary>

先用 `nvidia-smi` 利用率时间序列确认锯齿状饥饿（而非排队），再沿四段管线逐段取样：存储持续读带宽是否达标、CPU 是否被解码或切词打满、预处理 token id 分片是否已提前落盘。

</details>

下一站：[第 5 站 稳定性与容错](/explain/training/fault-tolerance/)——单个 step 已经够快，几万个 step 连跑三周靠什么不中断。

**延伸阅读。**

- [PyTorch DataLoader 文档](https://docs.pytorch.org/docs/stable/data.html) —— num_workers、pin_memory 与预取的语义；配数据加载时读构造参数那一节。
- [GPUDirect Storage](https://docs.nvidia.com/gpudirect-storage/) —— 绕开 CPU 拷贝的路径与它能救什么；读架构概览即可。
- [WebDataset](https://github.com/webdataset/webdataset) —— 把小文件打成大分片的动机；小文件读不动时读它。
