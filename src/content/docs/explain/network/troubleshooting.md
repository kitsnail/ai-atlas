---
title: 第 6 站 排障
description: 平均带宽正常而 step 变慢，按链路状态、误码计数、裸链路带宽三步收窄，直到锁定那一根线。
stage: budding
sidebar:
  order: 6
---

:::note[核心结论]
平均带宽正常而 step 变慢或作业报错时，按**链路状态 → 误码增量 → 裸链路测速**三步逐层砍候选集。每一步排除一层假设，直到在几百根线里锁定那一根坏线，再决定动手换件。
:::

## 链路 ACTIVE 不等于跑满，FEC 只有未纠回错误才会拉高尾延迟

InfiniBand（IB）端口显示 `ACTIVE` 只说明链路活着，宽度仍可能从 `4X` 掉到 `2X`、速率从 `400 Gb/s` 降到 `200`。带宽腰斩后，跨该链路的那步耗时直接翻倍，监控却看不到错误计数。

误码计数器是累计量，单次绝对值没有意义，必须隔 60 秒采两次看差值，且链路两端都要看。同时必须区分前向纠错（FEC）的两类错误：

```text
可纠回误码（correctable）   → 物理层原地恢复，仅增固定百纳秒级编解码延迟，绝不触发重传或尾延迟抖动
未纠回错误（uncorrectable） → 超出 FEC 纠错能力导致 CRC 丢包，触发传输层超时重传与尾延迟毛刺
```

单根线反复断连或出现未纠回错误，会让集合通信不断重建，线上表现为单个 rank 周期性拖慢整组、初始化偶发超时，或 `dmesg` 出现成串链路断开记录。

## 三步命令逐层砍候选：先查降速，再比误码增量，最后测裸链路

第一步查全网端口宽度与速率：

```bash
iblinkinfo -l
```

每端口输出一行，形如 `4X`、`ACTIVE`、`400.0 Gbps`。同型号、同位置端口应同宽同速，出现 `2X` 或 `200 Gbps` 的那一行就是降速退化点。

第二步查误码增量（不带本地标识符 LID 查本机，带 LID 查远端）：

```bash
perfquery
```

标准 `perfquery`（不带 `-x`，`-x` 查 64 位流量扩展计数）输出 `SymbolErrorCounter`、`PortRcvErrors`、`LinkErrorRecoveryCounter`。隔 60 秒跑两次，差值非零说明仍在恶化；查物理层 FEC 纠错与未纠回计数，改用 `mlxlink -d <设备> -c` 或 `ethtool --show-fec <网卡>`。

第三步在实验机测裸链路单流带宽（会打满链路）：

```bash
# 服务端：ib_write_bw -d mlx5_0 -F --report_gbits
# 客户端：ib_write_bw -d mlx5_0 -F --report_gbits <服务端IP>  # RoCEv2 另加 -x <gid_index>
ib_write_bw -d mlx5_0 -F --report_gbits
```

核对输出中的 `BW average [Gb/sec]`：明显低于额定速率说明链路或配置异常；裸链路跑满而 `nccl-tests` 的 `busbw` 很差，则问题在拥塞或多流争抢，不在这根线。

## 四类排障手段各有盲区，IB 与 RoCE 工具分裂且症状易混

IB 与融合以太网远程直接内存访问（RoCE）是两套命令体系，以太侧需换 `ethtool -S` 看循环冗余校验（CRC）与暂停计数，用 `lldpctl` 看邻居。

| 排障环节 | 作用 | 代价 | 线上失效信号 |
| --- | --- | --- | --- |
| **链路状态巡检** | 查 `iblinkinfo -l` 宽速与 `ACTIVE` | 无法暴露未降速的间歇误码 | 同型端口掉至 `2X` / `200 Gbps` |
| **误码与 FEC 差值** | 隔 60 秒比增量，定位仍在恶化的链路 | 需两端对照，RoCE/IB 命令分裂 | 未纠回错误或恢复计数持续递增 |
| **以太侧计数与邻居** | `ethtool -S` 查 CRC/暂停，`lldpctl` 查拓扑 | 与 IB 工具割裂，排查链路割断 | CRC 暴涨、暂停帧打满、邻居错位 |
| **perftest 裸链路测速** | 验证单流、单队列对硬件极限 | 抢占带宽，且不反映多流 incast | 实测 `BW average` 远低于线速 |

:::caution[四个最容易踩的排障误判]
- **用 perftest 单流结果判断业务性能** → 它只测单流单队列对，不含多流与 incast；单流跑满业务仍慢是常见组合。
- **只看一端计数器，或只看累计绝对值** → 历史累计不代表现在在坏，必须两端隔 60 秒比差值。
- **看到 CRC 在涨直接换线** → 线缆、光模块与端口症状相同，未隔离前盲换成本高且易换错。
- **把链路反复断连当偶发抖动** → 端口闪断迫使集合通信反复重建，在 step time 上打出随机尖刺。
:::

**一句话复述。** 先看链路是否 `ACTIVE` 且跑在额定速率，再看误码计数两次采样的差值，最后用 perftest 确认裸链路能力；三步把范围收到一根线——平均带宽正常，不代表没有一根线在拖整组。

**自检：这根链路的错误计数现在还在涨吗，你怎么证明？**

<details>
<summary>核对思路</summary>

在链路两端分别执行 `perfquery`（或以太侧 `ethtool -S`、物理层 `mlxlink -d <设备> -c`），间隔 60 秒再采一次并计算差值；重点核对 `SymbolErrorCounter`、`PortRcvErrors`、`LinkErrorRecoveryCounter` 及未纠回 FEC 计数是否出现非零增量。

</details>

回到地图：[AI 网络六站总览](/explain/network/)——带宽买得到，尾延迟买不到。

**延伸阅读。**

- [perftest](https://github.com/linux-rdma/perftest) —— `ib_write_bw`、`ib_write_lat` 的用法与坑；测裸链路前读 README。
- [perfquery(8)](https://man7.org/linux/man-pages/man8/perfquery.8.html) —— 计数器各字段含义；不确定某项增量含义时查。
- [iblinkinfo(8)](https://man7.org/linux/man-pages/man8/iblinkinfo.8.html) —— 宽度、速率与链路状态字段；核对是否降速时对照。
