import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

const ROOT = 'src/content/docs';
const PUBLIC = 'public';
const DIAGRAMS_DIR = join(PUBLIC, 'diagrams');
const DOC_PREFIXES = ['/explain/', '/operate/', '/decide/'];
const ALLOWED_PREFIX = /^(\/|https?:\/\/|mailto:|#)/;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function resolvesDoc(link) {
  const clean = link.replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!clean) return true;
  const base = join(ROOT, clean);
  return ['.md', '.mdx', '/index.md', '/index.mdx'].some((ext) => existsSync(base + ext));
}

function stripNonBody(raw) {
  return raw
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/```[\s\S]*?```/g, '');
}

const files = walk(ROOT).filter((f) => {
  const name = basename(f);
  return /\.mdx?$/.test(name) && !name.startsWith('_');
});

const errors = [];
const usedDiagrams = new Set();
let checkedDocs = 0;
let checkedAssets = 0;
let checkedSvgs = 0;

for (const file of files) {
  const rel = relative(ROOT, file);
  const body = stripNonBody(readFileSync(file, 'utf8'));
  const docLinks = new Set();
  const imgAssets = new Set();
  const relTargets = new Set();

  for (const m of body.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)/g)) {
    const target = m[1];
    if (target.startsWith('/')) imgAssets.add(target);
  }
  for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+[^)]*)?\)/g)) {
    const target = m[1];
    if (!ALLOWED_PREFIX.test(target)) {
      relTargets.add(target);
      continue;
    }
    if (target.startsWith('/') && !imgAssets.has(target)) {
      docLinks.add(target);
      if (target.startsWith('/diagrams/')) usedDiagrams.add(target.replace(/[?#].*$/, ''));
    }
  }
  for (const m of body.matchAll(/\b(href|src)=(["'])([^"']*)\2/gi)) {
    const attr = m[1].toLowerCase();
    const target = m[3].trim();
    if (!ALLOWED_PREFIX.test(target)) {
      relTargets.add(target);
      continue;
    }
    if (attr === 'href' && target.startsWith('/')) {
      docLinks.add(target);
      if (target.startsWith('/diagrams/')) usedDiagrams.add(target.replace(/[?#].*$/, ''));
    }
  }
  for (const m of body.matchAll(/<img\b[^>]*\bsrc=(["'])(\/[^"']*)\1/gi)) {
    imgAssets.add(m[2].trim());
  }

  for (const target of relTargets) {
    errors.push(`${rel}: 禁止相对路径链接 -> ${target}`);
  }
  for (const link of docLinks) {
    if (!DOC_PREFIXES.some((p) => link.startsWith(p))) continue;
    checkedDocs += 1;
    if (!resolvesDoc(link)) errors.push(`${rel}: 断链 -> ${link}`);
  }
  for (const asset of imgAssets) {
    checkedAssets += 1;
    const clean = asset.replace(/[?#].*$/, '');
    usedDiagrams.add(clean);
    if (!existsSync(join(PUBLIC, clean.slice(1)))) {
      errors.push(`${rel}: 静态图片不存在 -> ${asset}`);
    }
  }
}

if (existsSync(DIAGRAMS_DIR)) {
  const svgs = walk(DIAGRAMS_DIR)
    .filter((f) => f.endsWith('.svg'))
    .map((f) => `/${relative(PUBLIC, f).replace(/\\/g, '/')}`);
  const svgRules = [
    [/\bviewBox\s*=\s*["'][^"']+["']/, '缺少 viewBox 属性'],
    [/\brole\s*=\s*["']img["']/, '缺少 role="img"（无障碍）'],
    [/<title\b/, '缺少 <title> 元素（无障碍）'],
    [/<desc\b/, '缺少 <desc> 元素（无障碍）'],
    [/prefers-color-scheme\s*:\s*dark/, '缺少暗色主题样式（prefers-color-scheme: dark）'],
  ];
  const draftMarkers = ['[待核实', 'chip-to-cluster', '（✓）', '（△）'];
  for (const svg of svgs) {
    if (!usedDiagrams.has(svg)) errors.push(`孤儿图表未被引用 -> ${svg}`);
    checkedSvgs += 1;
    const text = readFileSync(join(PUBLIC, svg.slice(1)), 'utf8');
    for (const [re, msg] of svgRules) {
      if (!re.test(text)) errors.push(`${svg}: ${msg}`);
    }
    for (const marker of draftMarkers) {
      if (text.includes(marker)) errors.push(`${svg}: 残留审稿/草稿记号 -> ${marker}`);
    }
  }
}

if (errors.length) {
  console.error(`链接与资源校验失败：${errors.length} 项错误（文档链接 ${checkedDocs} 条，图片 ${checkedAssets} 条，SVG ${checkedSvgs} 张）`);
  for (const e of errors.sort()) console.error(' -', e);
  process.exit(1);
}
console.log(`链接与资源校验通过：文档链接 ${checkedDocs} 条，图片 ${checkedAssets} 条，SVG ${checkedSvgs} 张`);
