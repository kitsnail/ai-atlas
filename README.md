# AI Atlas

AI Atlas 是一个 AI 技术文档站点，把内容按**体裁**和**领域**两个维度组织。

- 体裁分三类：**理解**（explain）、**操作**（operate）、**决策**（decide）。
- 领域是体裁之下的目录，例如 `infra`。

线上地址：<https://ai-atlas.kitsnail87.workers.dev>

## 技术栈

- [Astro](https://astro.build) 7.2.10
- [Starlight](https://starlight.astro.build) 0.43.2（文档主题，内置 Tailwind 样式）
- [Pagefind](https://pagefind.app)（Starlight 构建时生成的全文搜索索引）
- Cloudflare Workers 静态资源（产物目录为 `dist/`）

## 本地开发

依赖：Node.js 22.12 或更高版本（见 `.nvmrc`），pnpm 10.28.2（见 `package.json` 的 `packageManager`）。

```bash
pnpm install        # 安装依赖
pnpm dev            # 启动开发服务器（astro dev）
pnpm build          # 构建静态站点到 dist/，构建前会先运行 check:content
pnpm build:deploy   # 与线上一致：补全 Git 历史后再构建（完整仓库会跳过拉取）
pnpm preview        # 预览 dist/ 中的构建产物（astro preview）
pnpm dev:worker     # 用 wrangler 在本地模拟 Workers 运行环境
```

## 内容结构

文档位于 `src/content/docs/<体裁>/<领域>/<slug>.md`，例如：

```text
src/content/docs/explain/infra/sriov-concepts.md
src/content/docs/operate/infra/sriov-on-kubernetes.md
src/content/docs/decide/infra/cni-calico-vs-cilium.md
```

- **体裁（kind）由一级目录决定**：只能是 `explain`、`operate`、`decide` 之一。
- **领域是二级目录**，同一体裁下可以有多个领域。
- 每个目录下的 `index.md` 是该体裁或领域的索引页，不参与 frontmatter 校验。

## frontmatter 规范

| 适用范围 | 字段 | 要求 |
| --- | --- | --- |
| 全部 | `title` | 必填，非空字符串 |
| 全部 | `description` | 填写时不超过 160 字符 |
| 全部 | `stage` | 取值 `seedling` / `budding` / `evergreen`，缺省为 `seedling` |
| operate | `appliesTo` | 必填，适用的环境或版本说明 |
| operate | `verified` | 必填，布尔值（实机跑通填 `true`，基于文档推演未实机跑通填 `false`） |
| operate | `verifiedAt` | 必填，格式 `YYYY-MM-DD` |
| operate | `risk` | 必填，取值 `low` / `medium` / `high` |
| operate | `minutes` | 必填，正整数 |
| decide | `status` | 必填，取值 `evaluating` / `decided` / `superseded` |
| decide | `verdict` | 必填，决定或结论的简短描述 |
| decide | `decidedAt` | 必填，格式 `YYYY-MM-DD` |

`pnpm check:content`（由 `scripts/check-content.mjs` 实现）在每次构建前强制校验上表中的 `title`、`description` 长度、operate 与 decide 的必填字段及取值。任何一项缺失或不合法都会使校验失败，构建随之中止。注意：校验器不检查 `stage` 的取值，该字段由 schema 的默认值兜底。

## 时效规则

operate 文档在 `verified: true` 且 `verifiedAt` 距今超过 90 天时，页面标题下方会显示过期提示，内容为该文档最后验证日期与已过去的天数。维护者应在复核操作步骤后更新 `verifiedAt`。

## 发布流程

`dist/` 不再纳入版本控制，构建和部署都在 Cloudflare Workers Builds 中完成。

1. 本地只提交源码：`git add -A && git commit`（`dist/` 已被 `.gitignore` 忽略）。
2. 推送到主分支：`git push origin main`。
3. Workers Builds 检测到 `main` 的新提交后执行 Deploy command `npx wrangler deploy`。它会先运行 `wrangler.jsonc` 里的 `build.command`（`pnpm build:deploy`：补全浅克隆历史 → `pnpm build`，`prebuild` 会运行 `check:content`），再发布 `dist/` 中的静态资源。
4. 非 `main` 分支触发的 Preview 构建执行 `npx wrangler preview`，同样会先运行 `build.command`。`wrangler.jsonc` 中的空 `previews` 块是 `wrangler preview` 的必需项。
5. 构建失败时不会部署，线上仍是上一版。

Workers Builds 检出的是浅克隆，只有最新一次提交。浅克隆会让 Starlight 的“最近更新”把每一页都算成构建当天，因此 `build:deploy` 会先用 `git fetch --unshallow origin` 补全历史；补不全就中止构建，而不是带着错误日期上线。

CI 定义见 `.github/workflows/ci.yml`，在对 `main` 的 push 和 pull request 上运行安装依赖和 `pnpm build:deploy`，与 Cloudflare 使用同一条构建命令，用于在合并前发现问题。

## Cloudflare 一次性配置

以下步骤由仓库维护者在 Cloudflare 控制台完成，只需配置一次：

1. 进入 **Workers & Pages → Create → Connect to Git**，选择本仓库。
2. 构建配置（**Settings → Build**）：
   - Build command：留空（或填 `true`）
   - Deploy command：`npx wrangler deploy`
   - Preview command：保持默认 `npx wrangler preview`
   - 不需要设置 Root directory，仓库根目录即项目根目录。
3. 版本由仓库内文件决定，无需额外变量：Node 版本取自 `.nvmrc`（22.12.0），pnpm 版本取自 `package.json` 的 `packageManager`（10.28.2）。
4. 生产域名为 `ai-atlas.kitsnail87.workers.dev`。

构建命令写在 `wrangler.jsonc` 的 `build.command` 里，`wrangler deploy` 和 `wrangler preview` 都会触发它，所以控制台不用再配一份；两边都配会让构建执行两次。`previews` 块也必须在 `wrangler.jsonc` 中，否则预览构建会报 `missing a previews block`。

## 目录说明

- `src/content/docs/`：全部文档内容，按体裁和领域组织。
- `src/components/`、`src/styles/custom.css`：站点组件与样式。
- `scripts/check-content.mjs`：frontmatter 校验器，由 `pnpm check:content` 调用，构建前自动执行。
- `scripts/prepare-deploy-history.mjs`：部署前补全浅克隆的 Git 历史，由 `pnpm build:deploy` 调用。
- `wrangler.jsonc`：Workers 配置，静态资源目录为 `./dist`，未匹配路径返回 404 页面；`build.command` 供 deploy/preview 触发构建，`previews` 为空块以满足 `wrangler preview`。
- `.github/workflows/ci.yml`：持续集成配置。
- `.claude/skills/writing-atlas-docs/`：Claude Code 项目技能，约束 AI 撰写 explain / operate / decide 页面；[README.md](.claude/skills/writing-atlas-docs/README.md) 是给人读的使用说明与案例。不参与站点构建。
- `dist/`：`pnpm build` 生成的构建产物，本地保留、不纳入版本控制，由 Cloudflare 在构建时生成。
