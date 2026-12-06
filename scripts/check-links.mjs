import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = 'src/content/docs';
const DOC_PREFIXES = ['/explain/', '/operate/', '/decide/'];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function resolves(link) {
  const clean = link.replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!clean) return true;
  const base = join(ROOT, clean);
  return ['.md', '.mdx', '/index.md', '/index.mdx'].some((ext) => existsSync(base + ext));
}

const files = walk(ROOT).filter(
  (f) => /\.mdx?$/.test(f) && !f.split('/').pop().startsWith('_'),
);

const errors = [];
let checked = 0;

for (const file of files) {
  const raw = readFileSync(file, 'utf8');
  const links = new Set();
  for (const m of raw.matchAll(/\]\((\/[^)\s]+)\)/g)) links.add(m[1]);
  for (const m of raw.matchAll(/href="(\/[^"]*)"/g)) links.add(m[1]);

  for (const link of links) {
    if (!DOC_PREFIXES.some((p) => link.startsWith(p))) continue;
    checked += 1;
    if (!resolves(link)) errors.push(`${relative(ROOT, file)} -> ${link}`);
  }
}

if (errors.length) {
  console.error(`内部链接校验失败：${errors.length} 条断链（共检查 ${checked} 条）`);
  for (const e of errors.sort()) console.error(' -', e);
  process.exit(1);
}
console.log(`内部链接校验通过：${checked} 条`);
