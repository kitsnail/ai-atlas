---
title: 本地构建与预览
description: 在本机安装依赖、构建静态站点并预览结果，包括验证、回滚和常见问题的处理。
appliesTo: "Node 22.12+ / pnpm 10+"
verifiedAt: 2025-12-01
risk: low
minutes: 5
---

## 前置条件

需要 Node.js 22.12 或更高版本，以及 pnpm 10 或更高版本。可以分别用 `node -v` 和 `pnpm -v` 检查。

## 步骤

1. 安装依赖：`pnpm install`。
2. 构建站点：`pnpm build`，产物输出到 `dist/`。
3. 预览构建结果：`pnpm preview`，然后在浏览器打开终端里显示的本地地址。

## 验证

构建成功后，`dist/index.html` 应当存在，并且 `pnpm build` 的最后输出没有报错。预览时首页应能打开，侧边栏中“理解”“操作”“决策”三个分组都能展开。

## 回滚

构建产物都在 `dist/` 和 `.astro/` 中，二者都可以删除后重新构建。删除 `dist/` 后执行 `pnpm build` 即可回到干净状态。

## 常见问题

- `pnpm build` 报 Node 版本错误：升级到 Node 22.12 或更高版本，再重新执行。
- 页面样式或搜索异常：删除 `.astro/` 和 `dist/`，重新执行 `pnpm build`。
- `pnpm install` 提示忽略了构建脚本：这是 pnpm 的安全提示。若依赖的原生二进制已随包安装，构建通常仍可正常进行。
