---
title: 附录 三条路线与术语速查
description: 按问题而不是按顺序读：训练喂不上走 1-2-4-5，存档拖慢走 3-6-5，做预算走 6-1-4；附一张挡路术语表。
stage: budding
sidebar:
  order: 99
---

附录不按顺序读。带着具体问题来，走对应路线；三条都不像，回[AI 存储地图](/explain/storage/)从第 1 站顺着读，25–30 分钟。

## 路线 A　训练一直等数据

带着问题来：GPU 利用率呈锯齿，加卡不加吞吐，不知卡在链路、拷贝还是文件数。

1. **[第 1 站 数据形态与预处理](/explain/storage/data-shape/)**：算一个 epoch 要搬多少字节、拆成多少文件；分片太小，先到顶的是请求数而非带宽。
2. **[第 2 站 读路径与零拷贝](/explain/storage/read-path/)**：数拷贝手数，从挂载点与 `nvidia_fs` 查 GPU 直连存储是否生效；装而未生效是静默的。
3. **[第 4 站 多作业共享](/explain/storage/caching/)**：算命中率与单次命中省下的搬运，判断一百个作业是不是把同一份数据搬了一百遍。
4. **[第 5 站 元数据与一致性](/explain/storage/metadata/)**：用文件数折算 open 次数，对照名字服务每秒能答多少。

不看第 3、6 站：写路径与账单不回答这一问（若存档窗口压在 step 上，转路线 B）。产出是一句定位：瓶颈在字节、拷贝、重复搬运还是名字排队。

## 路线 B　step 周期性卡顿

带着问题来：每 N 步卡一次，平均值看不出来，不知该不该改异步、该留几份。

1. **[第 3 站 写路径与写放大](/explain/storage/checkpoint/)**：按 14 字节每参数算一次存档的 GB 与秒数，分清同步与异步各自的代价。
2. **[第 6 站 容量、分层与成本](/explain/storage/capacity/)**：把份数乘进账单，确认保留策略才是大头，而非压缩率。
3. **[第 5 站 元数据与一致性](/explain/storage/metadata/)**：每个 rank 写独立分片，文件数随卡数涨，元数据操作跟着涨；多节点并发写边界另见[CSI 共享文件系统](/explain/storage/csi-shared-filesystem/)。

不看第 1、2、4 站：那是读侧，调读参数改不动写窗口。产出是三个数：单次存档 GB、耗时秒数、月占 TB；先减份数或换异步，再谈加盘。

## 路线 C　要交一份容量与分层方案

带着问题来：明年买多少盘，什么数据放哪一层，预算怎么报。

1. **[第 6 站 容量、分层与成本](/explain/storage/capacity/)**：三档与有效容量，先把副本或校验的倍数除掉，再谈标称容量。
2. **[第 1 站 数据形态与预处理](/explain/storage/data-shape/)**：一个 epoch 的字节数与文件数，决定数据集那一行要多少。
3. **[第 4 站 多作业共享](/explain/storage/caching/)**：共享缓存能折掉多少重复搬运，决定要不要单独插一层。

不看第 2、5 站：路径拷贝与名字服务决定跑不跑得满，不决定买多少 GB。产出是一张分层容量表加检查点份数，存档账按路线 B 补一遍。

## 术语速查

只收正文出现过、第一次读会挡路的词；「站」列指向首次给出定义的那一站。

| 词 | 一句话 | 站 |
| --- | --- | --- |
| 有效字节 | 解码与补长之后真正要搬的字节，大于落盘字节 | [1](/explain/storage/data-shape/) |
| 分片 | 预处理把样本打包成的文件，大小决定请求数 | [1](/explain/storage/data-shape/) |
| IOPS | 每秒能处理的读写请求数，小 IO 先到顶 | [1](/explain/storage/data-shape/) |
| 词元（Token） | 切词后的最小单位，训练循环读的是它的 id | [1](/explain/storage/data-shape/) |
| 切词（Tokenize） | 把文本换成 id，必须挪到训练循环之外 | [1](/explain/storage/data-shape/) |
| padding | 批内序列补到等长，补出来的字节不算损失 | [1](/explain/storage/data-shape/) |
| DMA | 设备不经过 CPU 直接读写内存的搬运方式 | [2](/explain/storage/read-path/) |
| 反弹缓冲区 | CPU 把页缓存拷进用户态的那一段内存 | [2](/explain/storage/read-path/) |
| 页缓存 | 内核留在主机内存里的读缓存 | [2](/explain/storage/read-path/) |
| GDS | 让 DMA 直接写显存，砍掉 CPU 那次拷贝 | [2](/explain/storage/read-path/) |
| 零拷贝 | 省主机内存与 CPU，不省 PCIe 与网络 | [2](/explain/storage/read-path/) |
| 检查点（Checkpoint） | 训练状态的存档，写的时候读全部让路 | [3](/explain/storage/checkpoint/) |
| 写放大 | 物理写大于逻辑写的倍数，来自副本与校验 | [3](/explain/storage/checkpoint/) |
| 三副本 | 每份写三份，可用容量只剩三分之一 | [3](/explain/storage/checkpoint/) |
| 纠删码（EC） | 数据块加校验块，8+2 总占用是原始数据的 1.25 倍（额外冗余 25%） | [3](/explain/storage/checkpoint/) |
| 异步存档 | 把写摊到后续 step，代价是多留一份快照 | [3](/explain/storage/checkpoint/) |
| 命中率 | 再次读到已缓存字节的比例，由访问模式决定 | [4](/explain/storage/caching/) |
| LRU | 淘汰最久未用的块，顺序扫描下命中率趋近零 | [4](/explain/storage/caching/) |
| 冷启动 | 首轮全不命中，第一个 epoch 一定慢 | [4](/explain/storage/caching/) |
| 扇出 | 一层缓存失效，指着它的作业同时回源 | [4](/explain/storage/caching/) |
| 名字服务 | 回答 open、stat、readdir 的那条路径 | [5](/explain/storage/metadata/) |
| MDT | Lustre 里集中回答元数据的目标 | [5](/explain/storage/metadata/) |
| DNE | 把目录分到多个 MDT 的机制，建目录时定 | [5](/explain/storage/metadata/) |
| close-to-open | NFSv4 的一致性窗口，重新 open 才保证读到新数据 | [5](/explain/storage/metadata/) |
| 分层 | 按访问频率把容量切档，越冷每 GB 越便宜 | [6](/explain/storage/capacity/) |
| 有效容量 | 标称容量除掉副本或校验倍数之后的数 | [6](/explain/storage/capacity/) |
| 恢复时间 | 从冷层拉回存档要等的时间，分层常漏算了它 | [6](/explain/storage/capacity/) |
| CSI | 容器存储接口，把持久卷从供应到挂载交到节点上 | [专题](/explain/storage/csi-shared-filesystem/) |
| RWX / ROX | 多节点读写 / 多节点只读访问模式，决定卷的跨节点挂载准入 | [专题](/explain/storage/csi-shared-filesystem/) |
