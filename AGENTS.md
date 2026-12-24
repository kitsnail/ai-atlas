# AGENTS.md

给在本仓库工作的编码 agent 的说明。人读的入门文档是 [README.md](README.md)；写页面的规则在 [.claude/skills/writing-atlas-docs/SKILL.md](.claude/skills/writing-atlas-docs/SKILL.md)。改内容前先读技能，本文件只讲仓库层面的约定。

## 项目

AI Atlas 是一个 AI 技术文档站点。内容按两个维度组织：

- **体裁（kind）**：`explain`（理解：这是什么、为什么这样）、`operate`（操作：照着做）、`decide`（决策：A 还是 B）。
- **领域（domain）**：体裁下的二级目录，如 `infra`、`gpu`、`ray`。

技术栈：Astro 7.2.10 + Starlight 0.43.2，Pagefind 全文搜索，Cloudflare Workers 托管静态资源。线上地址 <https://ai-atlas.kitsnail87.workers.dev>。

## 命令

| 命令 | 说明 |
| --- | --- |
| `pnpm install` | 安装依赖 |
| `pnpm dev` | 本地开发服务器 |
| `pnpm check:content` | frontmatter 校验，改内容后必跑 |
| `pnpm check:links` | 站内链接校验 |
| `pnpm build` | 构建；`prebuild` 自动跑上面两项 |
| `pnpm build:deploy` | 与 CI / Cloudflare 一致的构建（先补全浅克隆历史） |

Node 版本取自 `.nvmrc`（22.12.0），pnpm 版本取自 `package.json` 的 `packageManager`（10.28.2）。不要换版本，否则本地结果和 CI 不一致。

## 目录

```text
src/content/docs/<kind>/<domain>/<slug>.md   正文
src/content/docs/<kind>/index.mdx            体裁索引页（不校验 frontmatter）
src/content/docs/<kind>/<domain>/index.md    领域索引页（不校验 frontmatter）
research/<slug>.md                           工作研究笔记（不参与站点构建，成熟后拆入 src/content/docs/）
public/diagrams/<domain>/<name>.svg          图，按领域分目录
src/styles/custom.css                        站点样式，含 .atlas-figure
scripts/check-content.mjs                    frontmatter 校验器
scripts/check-links.mjs                      链接校验器
```

`_` 开头的文件与 `index.*` 不参与 frontmatter 校验。

## 内容约定

**路径**：`src/content/docs/<kind>/<domain>/<slug>.md`，slug 用英文 kebab-case。新建领域目录要说明理由，并同步在 `astro.config.mjs` 与 `src/components/KindIndex.astro` 登记中文名称。

**frontmatter**（`pnpm check:content` 强制）：

| 适用范围 | 字段 | 要求 |
| --- | --- | --- |
| 全部 | `title` | 必填，非空 |
| 全部 | `description` | ≤160 字符；写结论，不写「本文介绍」 |
| 全部 | `stage` | `seedling` / `budding` / `evergreen` |
| operate | `appliesTo`、`verified`、`verifiedAt`、`risk`、`minutes` | 全必填；`verified` 为布尔值（实机跑通 `true`，未实机跑通 `false`）；`verifiedAt` 为 `YYYY-MM-DD` |
| decide | `status`、`verdict`、`decidedAt` | 全必填；`decidedAt` 为 `YYYY-MM-DD` |

**三类体裁的骨架不同，不要混用**：

- **explain**：一条主线贯穿全页，采用 Slide-Doc（PPT 思维 + 文档流）形态：顶部 `:::note[核心结论]` 结论前置；正文用 3～5 个判断句式二级标题（`##`，最多 6 个，禁止 `###` 及以上）激活右侧目录；散文只讲因果且纯文本单段 ≤100 字（`check:content` 对 >140 字告警），公式与心算独立成 `text` 块，3 个以上并列取舍进 4 列表（手段 / 作用 / 代价 / 线上失效信号），常见误判直接用 `:::caution`（`**误判** → 真相`）；核心论断配只读命令及输出形态与判读，文末带下一站直链。标题形如「第 N 站 ……」「专题 ……」；各领域的 `appendix.md` 不受二级标题数量限制，路线与术语表须带站内直链。
- **operate**：只用 5 个二级标题，顺序固定：`## 前置条件` / `## 步骤` / `## 验证` / `## 回滚` / `## 常见问题`。每步都有命令与单独的预期输出。
- **decide**：结论由评估维度推出；`status` 在用户拍板前保持 `evaluating`。

**图**：用 SVG，放 `public/diagrams/<domain>/`，正文这样引：

```html
<figure class="atlas-figure">
  <img src="/diagrams/<domain>/<name>.svg" alt="一句话描述图的内容" />
  <figcaption>图 N　看的是哪一件事。</figcaption>
</figure>
```

路径以 `/diagrams/` 开头，不要写相对路径。旧页面里的纯 ASCII 字符画逐步替换，不新增。

## 校验

改完内容按顺序跑，贴出输出再汇报：

```bash
pnpm check:content
pnpm check:links
pnpm build
```

`check:content` 会指出文件与字段；`check:links` 检查站内链接是否指向存在的页面。CI 用 `pnpm build:deploy`，与 Cloudflare 使用同一条命令。

## 硬约束

- **不 commit、不 push**，除非用户明确要求。提交用 Conventional Commits（`docs:`、`fix:`、`chore:`）。
- **不读、不改**工作区里别人的未跟踪文件。
- `dist/` 不入库；构建产物只留在本地。
- **凭据不落地**：kubeconfig、token、证书不复制进仓库，不在命令输出里回显，不 `cat` 凭据文件。
- 共享集群的写操作（安装、修改、删除资源）先确认再执行；只读命令可直接跑。
- 不改用户的默认模型设置。
- 说「已通过 / 已修复」之前必须有命令输出或对象状态作证据，并标明验证范围。

## 编排

用户要求「只负责规划调度」或指定子任务模型时，按 [SKILL.md](.claude/skills/writing-atlas-docs/SKILL.md) 的「编排模式」执行。要点：

- 编排者不写文件，只做规划、写 brief、读产出、跑校验、汇报。
- 每条 brief 带三个数字：产物行数上限、回复行数上限、引用长度上限。
- 一件密集产物（SVG、长表、整页正文）一个子任务。
- 改写已有页面时，brief 列出「不得改动」的不变量。
- 验收用 `grep` 查术语与编号，不靠通读。

## 常见坑

| 现象 | 原因 |
| --- | --- |
| `check:content` 报 operate 缺字段 | 漏了 `appliesTo` / `verified` / `verifiedAt` / `risk` / `minutes` |
| 构建时链接 404 | 引用的页面还没建，或 slug 拼错 |
| 图不显示 | 用了相对路径；应以 `/diagrams/...` 开头 |
| 术语前后不一致 | 没有统一词表；用 `grep -rn <词> src/content/docs/` 查变体 |
| explain 出现三级标题或二级标题超 6 个 | 层级过碎；每页保持 3～5 个判断句式 `##` 即可 |
| 页面超长 | explain 超过 1200 汉字，先合并相邻段，再考虑拆页并说明理由 |
