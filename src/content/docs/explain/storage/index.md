---
title: AI 存储与数据供给怎么读：一张地图，六个站
description: GPU 饿死很少因为算力不够。存储只回答三个问题——每 GB 多少钱、每秒能读多少、元数据扛不扛得住几万客户端；六个站按这三问排。
stage: budding
sidebar:
  order: 0
---

算力和网络补齐后，GPU 的等待几乎都追到存储上。存储只回答三问：每 GB 多少钱、每秒能读多少、元数据扛不扛得住几万客户端；本地盘、并行文件系统和对象存储，都是这三问的不同答案。

第 1、2、4 站答「读多快」，第 5 站答「元数据」，第 6 站答「每 GB 多少钱」；第 3 站是隐藏的写账——存档不读也占容量，写时还要和读抢盘。

<figure class="atlas-figure">
  <img src="/diagrams/storage/overview-map.svg" alt="AI 存储三问、隐藏写账与六个站点的归属地图" />
  <figcaption>图 1　存储的三问、隐藏写账与六个站的归属。</figcaption>
</figure>

六站与地图一一对应。

| 站 | 站点 | 读完能说清 |
| --- | --- | --- |
| 1 | [数据形态与预处理](/explain/storage/data-shape/) | 小文件还是大分片，决定后面的带宽用不用得上 |
| 2 | [读路径与零拷贝](/explain/storage/read-path/) | 字节从盘到显存过几手，零拷贝省掉哪一手 |
| 3 | [写路径与写放大](/explain/storage/checkpoint/) | 一次存档为什么能拖慢 step，多写的那几倍从哪来 |
| 4 | [多作业共享](/explain/storage/caching/) | 一百个作业读同一份数据，怎么不重复搬一遍 |
| 5 | [元数据与一致性](/explain/storage/metadata/) | 几万客户端同时 open，先垮的是名字服务 |
| 6 | [容量、分层与成本](/explain/storage/capacity/) | 同样容量哪层贵十倍，什么数据放哪层 |

延伸专题：[CSI 共享文件系统](/explain/storage/csi-shared-filesystem/)——把访问模式的边界从单节点挪到存储网上，补齐多节点 ROX 读集与 RWX 存档的挂载边界。

按 1 到 6 读，约 25–30 分钟；带问题来，走[附录的三条路线](/explain/storage/appendix/)。这张地图是[训练集群地图](/explain/training/)第 4 站的展开。一句话复述：数据形态定字节，读路径定速度，存档定写账，缓存管共享，元数据管名字，分层管价钱。
