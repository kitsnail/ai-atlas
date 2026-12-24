# writing-atlas-docs 使用说明

给人读的说明。[SKILL.md](SKILL.md) 是给 Claude 读的技能正文；本文件不在它的加载路径里（正文不引用本文件），不会顶替技能内容。

## 它做什么

在本仓库写 explain（理解）、operate（操作）、decide（决策）三类页面。两种用法：

- **自己写**：Claude 直接按体裁规则产出草稿。
- **编排模式**：你只负责规划、调度、管理，执行派给子任务（例如 Haiku）。

它不负责：frontmatter 是否合法由 `pnpm check:content` 判定；提交与发布见仓库根的 [README.md](../../../README.md)。

## 怎么调起来

- **手动**：消息开头写 `/writing-atlas-docs`，后面接需求。斜杠命令没出现就直接说需求，让它按 description 自动触发。
- **触发词**：理解 / 概念 / 是什么；操作 / 实战 / 部署 / runbook；决策 / 选型 / A 还是 B。

## 开工前你要给的输入

技能不替你假设的是四样：读者与环境需求、格式结构、事实、`verifiedAt` 与拍板结论。结构它照仓库样例，事实它自己取证，另外两样只能你来。

每类体裁的必问输入在体裁文件里，别到别处找：

| 体裁 | 必问输入 | 文件 |
| --- | --- | --- |
| explain | 读者；读完要能回答的 3 个问题；不讲的边界 | [explain.md](explain.md) |
| operate | 读者；**基线环境**；起点与终点；不覆盖的内容；**验证方式 A/B** | [operate.md](operate.md) |
| decide | 背景现状；硬约束；软偏好排序；候选；时限与可逆性 | [decide.md](decide.md) |

缺项它会一次问齐。它不接受「不回复就按默认走」「赶时间先开工」——没有输入，产出的就是一篇写给假想读者的文档。一次说清，省一轮来回。

## 编排模式

只在你要它「只负责规划调度」时进入。第一条消息里写明：

> 我只负责规划、调度、管理，执行派给 Haiku 子任务。

进入后，编排者只做：收集输入、规划、写 brief、读产出、决定返工、跑 `pnpm check:content` 与 `pnpm check:links`、汇报。取证、撰写、合并证据、改 frontmatter、把草稿挪进仓库，都派给子任务；中间产物放 `/tmp/atlas-<slug>/`。指定模型不可用时它会停下报告，不换模型、不自己动手。

每条子任务 brief 要带三个数字：产物行数上限、回复行数上限、引用长度上限；密集产物（SVG、长表、整页正文）一件一派。改写已有页面时，brief 还要列出「不得改动」的术语与事实。细节见 SKILL.md 的「编排模式」。

小改动不必用编排模式：brief 加一轮审查的成本比改动本身大。

## 只有人能做的三件事

1. 给上面那张表的输入。
2. decide 拍板（拍板前页面保持 `evaluating`）；operate 选 A 实机验证还是 B 未验证声明。
3. 提交、推送、发布。技能不 commit、不 push。

## 使用案例

### 一、decide：Calico 还是 Cilium

成品就在仓库里：`src/content/docs/decide/infra/cni-calico-vs-cilium.md`（`status: decided`、`verdict: 选用 Cilium`）。写新的决策页前先读它。

```text
/writing-atlas-docs

写一篇 decide：新建 kubespray 集群的 CNI 选型，候选 Calico、Cilium（也允许补充 Flannel）。
我只负责规划、调度、管理，执行派给 Haiku 子任务。

1. 背景现状：<集群规模、节点数、内核版本、现有集群用什么 CNI、团队对 eBPF 的熟悉程度>
2. 硬约束：<必须支持 NetworkPolicy；内核 ≥ 5.x；离线镜像；要与 SR-IOV、Multus 共存>
3. 软偏好（按重要性排序）：① 运维简单 ② 可观测性 ③ 性能 ④ 社区活跃度
4. 候选：Calico、Cilium；允许补充
5. 时限与可逆性：<本周内定；换 CNI 要重建集群>

可以参考 <某仓库> 的现状。
```

最后一行是授权：不写这句，它只读本仓库。

接下来会发生什么：

1. 按你的输入整理「需求 → 评估维度」对应表，**等你确认才继续**。维度在取证前定死，取证 brief 里不提你的倾向。
2. 每个候选一个并行子任务，同一套维度，各写各的 `evidence-*.md`。
3. 补一轮反方论证：每个候选最强的支持理由，以及对手最大的弱点。
4. 撰写：`status: evaluating`，`verdict` 写「建议 X，待确认」；正文固定 5 个二级标题。
5. 派新的子任务审查：维度能否追溯到需求；结论能否由维度推出；被放弃的候选优点有没有如实写出。
6. 你拍板后才改成 `decided` 并填 `decidedAt`。

对照成品可以核这几点：二级标题只有 5 个；每个维度挂到一条需求；没有证据的格子标「？」，不估填。

### 二、operate：一篇 runbook

成品：`src/content/docs/operate/infra/sriov-on-kubernetes.md`（`risk: high`、`minutes: 60`）。

```text
/writing-atlas-docs

写一篇 operate：在裸金属 K8s 上用 sriov-network-operator 把 VF 分配给 Pod。
编排模式，执行派 Haiku 子任务。

1. 读者：会 kubectl / helm / Linux 网络，第一次接触 SR-IOV
2. 基线环境：<发行版与内核、K8s 版本与部署方式、CNI、网卡型号与驱动、operator 与 Multus 版本>
3. 起点终点：<干净节点 → 两个 Pod 经 VF 互通，节点上出现对应扩展资源>
4. 不覆盖：OpenShift、OVS 硬件卸载、RDMA
5. 验证方式：B（没有测试环境）
```

第 5 项的后果不同，见 [operate.md](operate.md) 的「验证关卡」：选 A 要有测试环境和写操作授权，每个写操作前它会停下来问你，全部跑通才把执行日期填进 `verifiedAt`；选 B 填编写日期，正文开头声明未实机验证——那个日期不代表验证过，站点超过 90 天还会显示过期提示。

### 三、explain：概念页

成品：`src/content/docs/explain/infra/what-is-extended-resource.md`（无小标题，996 个汉字）。

```text
/writing-atlas-docs

写一篇 explain：Pod 怎么拿到硬件切出来的一块网卡。
读者：会 kubectl 的一线工程师，不懂 device plugin 与 CNI 内部。
读完要能回答：① 硬件怎么变成节点上可调度的数字 ② kubelet 交给容器的是什么 ③ 网口最后谁接上。
范围：不讲怎么部署 SR-IOV（那归 operate）。
```

它会先取证，再写一条贯穿全页的主线，写完做盲测：新的子任务只拿成稿回答那三个问题，答不出就是推导断了；还会标出凭空出现的概念。

## 怀疑它没按规矩走

| 现象 | 对应规则 |
| --- | --- |
| 没问读者和环境就开始写 | SKILL.md「核心」：这几样只能用户给 |
| 自创小标题、增删章节 | 结构照仓库样例 |
| `verifiedAt` 填了今天，但没有执行记录 | 只有 A 关卡跑通才填执行日期 |
| 结论顺着你的倾向写 | 倾向是输入，不是证据 |
| 编排模式下它亲自改了文件 | 该派子任务 |
| 通篇「通常」「可能会」 | 见 SKILL.md「格式约束」与各体裁的验收项 |

完整清单在 [SKILL.md](SKILL.md) 的「红旗」表。

## 这份说明的验证状态

- **已验证**：三份体裁规则做过两轮演练（RED/GREEN）——不带技能时出现不问输入、自创结构、篇幅超标、虚填 `verifiedAt`、结论跟着倾向走等问题，带上技能后都纠正了。
- **未验证**：新会话里的自动触发、真实子任务跑完整流程，都还没实跑过。第一次实跑后发现问题，报出来，按 writing-skills 的流程补测试再改。
