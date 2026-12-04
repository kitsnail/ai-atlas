import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';

const ROOT = 'src/content/docs';
const KINDS = ['explain', 'operate', 'decide'];
const RISKS = ['low', 'medium', 'high'];
const STATUSES = ['evaluating', 'decided', 'superseded'];
const errors = [];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(ROOT).filter(
  (f) => /\.mdx?$/.test(f)
    && !f.split('/').pop().startsWith('_')
    && !/^index\./i.test(f.split('/').pop()),
);

for (const file of files) {
  const rel = relative(ROOT, file);
  const kind = rel.split('/')[0];
  if (!KINDS.includes(kind)) continue;

  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) {
    errors.push(`${rel}: 缺少 frontmatter`);
    continue;
  }

  let data;
  try {
    data = parse(m[1]) ?? {};
  } catch (e) {
    errors.push(`${rel}: frontmatter 不是合法 YAML (${e.message})`);
    continue;
  }

  if (typeof data.title !== 'string' || !data.title.trim()) {
    errors.push(`${rel}: title 必填`);
  }
  if (data.description && String(data.description).length > 160) {
    errors.push(`${rel}: description 超过 160 字符`);
  }

  if (kind === 'operate') {
    for (const k of ['appliesTo', 'risk', 'minutes']) {
      if (data[k] === undefined || data[k] === null || data[k] === '') {
        errors.push(`${rel}: operate 缺少 ${k}`);
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(data.verifiedAt ?? ''))) {
      errors.push(`${rel}: operate 缺少合法的 verifiedAt（YYYY-MM-DD）`);
    }
    if (!RISKS.includes(data.risk)) {
      errors.push(`${rel}: risk 必须是 ${RISKS.join(' / ')}`);
    }
    if (!Number.isInteger(data.minutes) || data.minutes <= 0) {
      errors.push(`${rel}: minutes 必须是正整数`);
    }
  }

  if (kind === 'decide') {
    for (const k of ['status', 'verdict']) {
      if (!data[k]) errors.push(`${rel}: decide 缺少 ${k}`);
    }
    if (!STATUSES.includes(data.status)) {
      errors.push(`${rel}: status 必须是 ${STATUSES.join(' / ')}`);
    }
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(data.decidedAt ?? ''))) {
      errors.push(`${rel}: decide 缺少合法的 decidedAt（YYYY-MM-DD）`);
    }
  }
}

if (errors.length) {
  console.error('内容校验失败：');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}
console.log(`内容校验通过：${files.length} 个文件`);
