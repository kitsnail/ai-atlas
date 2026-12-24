---
title: 第 6 站 排障
description: 平均带宽正常而 step 变慢，按链路状态、误码计数、裸链路带宽三步收窄，直到锁定那一根线。
stage: seedling
sidebar:
  order: 6
---

**你在哪。** 最后一站。前五站讲机制，这一站讲顺序：平均带宽看着正常、step 却慢，或者作业突然报错，怎么在几百根线里把范围收到一根。三步依次是：链路是否还活着、还跑在额定速率；误码计数是否还在涨；裸链路本身能跑多快。每一步都把候选集砍掉一层，最后剩下的那根线才值得动手。

**三件必须记住的事。** 一是链路「活着」不等于「跑满」。InfiniBand（IB）端口的状态会显示 ACTIVE，但宽度可以从 4X 掉到 2X、速率从 400 Gb/s 掉到 200，原因是线缆、光模块或端口退化；带宽腰斩之后，跨这条链路的那一步传输时间直接翻倍，而监控上看不到任何错误计数。二是误码计数器是累计量，只能看差值。符号错误、接收错误、链路恢复次数都要隔一分钟采两次比差值，非零的增量才说明现在还在坏。注意区分前向纠错（Forward Error Correction，FEC）的两类错误：能原地纠回的误码在物理层直接恢复，只带来固定的百纳秒级编解码延迟，**绝不触发重传或尾延迟抖动**；只有超出纠错能力的**未纠回错误（uncorrectable codeword / CRC 丢包）**，才会触发传输层超时重传与尾延迟毛刺，表现为单个 rank 周期性拖慢整组。三是 perftest 只回答「这段裸链路本身能跑多快」，不回答业务性能。它测的是一条流、一个队列对，而训练的流量是多流加 incast；单流跑满、业务仍然慢，是正常组合。

**第一步，链路状态。**

```bash
iblinkinfo -l
```

每个端口一行，形如 `4X`、`ACTIVE`，后跟速率 `400.0 Gbps`。同型号、同位置的端口应该同宽同速；出现 2X 或 200 Gbps 的那一行就是退化点，查这根线的线缆、光模块和端口。

**第二步，误码计数。**

```bash
perfquery
```

不带本地标识符（Local Identifier，LID）时查本机端口，带 LID 查远端。`SymbolErrorCounter`、`PortRcvErrors`、`LinkErrorRecoveryCounter` 都在标准 `perfquery`（不带 `-x`）输出里；`-x` 查的是 64 位流量扩展计数器。隔 60 秒跑两次，差值非零说明还在坏；两端都要看。若要看光模块或物理层 FEC 纠错/未纠回计数，用 `mlxlink -d <设备> -c` 或 `ethtool --show-fec <网卡>`。

**第三步，裸链路测速。**

```bash
# 服务端：ib_write_bw -d mlx5_0 -F --report_gbits
# 客户端：ib_write_bw -d mlx5_0 -F --report_gbits <服务端IP>  # RoCEv2 另加 -x <gid_index>
ib_write_bw -d mlx5_0 -F --report_gbits
```

一端先起服务端，另一端带服务端 IP 当客户端（RoCEv2 需额外指定 `-x <gid_index>`）。输出里有 `BW average [Gb/sec]`。判读两件事：与端口额定速率对照，差得多说明链路或配置有问题；与 nccl-tests 的总线带宽（bus bandwidth，busbw）对照，裸链路好而 busbw 差，问题在拥塞或多流争抢，不在这根线。它会打满链路，只在实验机上敲。

**代价与征兆。** 这套流程的代价是工具分裂：IB 与融合以太网上的远程直接内存访问（RDMA over Converged Ethernet，RoCE）是两套命令，同一件事要看两个地方，以太侧换 `ethtool -S` 看循环冗余校验（Cyclic Redundancy Check，CRC）与暂停计数，换 `lldpctl` 看邻居。征兆则很具体：单个 rank 周期性拖慢整组、集合通信初始化偶发超时、`dmesg` 里成串的链路断开记录，都是同一根线在反复重连。计数器只增不减本身不可怕，要的是单位时间内的增量。

**容易走错的地方。** 用 perftest 的单流结果判断业务性能。只看一端计数器。看到 CRC 在涨就换线：先分清是线缆、光模块还是端口，三者症状相同，换错一样贵。把链路反复断连当偶发：端口忽上忽下会让集合通信反复重建，step time 上表现为随机尖刺。

**一句话检验：这根链路的错误计数现在还在涨吗，你怎么证明？** 一句话复述：先看链路是否 ACTIVE 且跑在额定速率，再看误码计数两次采样的差值，最后用 perftest 确认裸链路能力；三步把范围收到一根线——平均带宽正常，不代表没有一根线在拖整组。回到[地图](/explain/network/)：带宽买得到，尾延迟买不到。

**延伸阅读。**

- [perftest](https://github.com/linux-rdma/perftest) —— `ib_write_bw`、`ib_write_lat` 的用法与坑；测裸链路前读 README 的 Running Tests。
- [perfquery(8)](https://man7.org/linux/man-pages/man8/perfquery.8.html) —— 扩展计数器各字段的含义；某个计数在涨、不确定它意味着什么时查。
- [iblinkinfo(8)](https://man7.org/linux/man-pages/man8/iblinkinfo.8.html) —— 宽度、速率与链路状态字段；判断是不是降速时对照。
