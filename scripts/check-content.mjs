import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parse } from 'yaml';

const ROOT = 'src/content/docs';
const KINDS = ['explain', 'operate', 'decide'];
const STAGES = ['seedling', 'budding', 'evergreen'];
const RISKS = ['low', 'medium', 'high'];
const STATUSES = ['evaluating', 'decided', 'superseded'];
const OPERATE_FIELDS = ['appliesTo', 'verified', 'verifiedAt', 'risk', 'minutes'];
const DECIDE_FIELDS = ['status', 'verdict', 'decidedAt'];
const OPERATE_H2 = ['前置条件', '步骤', '验证', '回滚', '常见问题'];
const DECIDE_H2 = ['需求', '候选', '评估维度', '结论', '何时应当重新评估'];
const EXPLAIN_PARA_WARN_CJK = 140;
const errors = [];
const warnings = [];
const TODAY = new Date().toISOString().slice(0, 10);
const BANNED_PHRASES = ['chip-to-cluster', '这份素材', '所取素材', '本页不推断', '本页不下判断', '未取得真实样例'];
const BANNED_LATEX = /\$[^$\n]*\\(?:text|frac|times|approx|le|ge)\b/;
const BANNED_REVIEW_MARK = /[（(][✓△][）)]/;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function isValidDate(val, rawFm, field) {
  let str;
  if (typeof val === 'string') {
    str = val;
  } else if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const m = rawFm.match(new RegExp(`^${field}\\s*:\\s*['"]?([^'"\\s#]+)['"]?`, 'm'));
    str = m ? m[1] : val.toISOString().slice(0, 10);
  } else {
    return false;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, mo, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  const legal = dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d;
  // YYYY-MM-DD 字符串可直接按字典序比较；未来日期视为不合法
  return legal && str <= TODAY;
}

function checkH2(rel, kind, actual, expected) {
  const same = actual.length === expected.length && actual.every((h, i) => h === expected[i]);
  if (!same) {
    errors.push(`${rel}: ${kind} 二级标题必须为 [${expected.join(' / ')}]，实际为 [${actual.join(' / ')}]`);
  }
}

const files = walk(ROOT).filter((f) => {
  const name = basename(f);
  return /\.mdx?$/.test(name) && !name.startsWith('_') && !/^index\./i.test(name);
});

for (const file of files) {
  const rel = relative(ROOT, file);
  const kind = rel.split('/')[0];
  if (!KINDS.includes(kind)) continue;

  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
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
  if (typeof data.description !== 'string' || !data.description.trim()) {
    errors.push(`${rel}: description 必填且非空`);
  } else if (data.description.length > 160) {
    errors.push(`${rel}: description 超过 160 字符`);
  }
  if (!STAGES.includes(data.stage)) {
    errors.push(`${rel}: stage 必须是 ${STAGES.join(' / ')}`);
  }

  if (kind !== 'operate') {
    for (const k of OPERATE_FIELDS) {
      if (Object.hasOwn(data, k)) errors.push(`${rel}: ${kind} 禁止包含 operate 字段 ${k}`);
    }
  }
  if (kind !== 'decide') {
    for (const k of DECIDE_FIELDS) {
      if (Object.hasOwn(data, k)) errors.push(`${rel}: ${kind} 禁止包含 decide 字段 ${k}`);
    }
  }

  if (kind === 'operate') {
    for (const k of ['appliesTo', 'risk', 'minutes']) {
      if (data[k] === undefined || data[k] === null || data[k] === '') {
        errors.push(`${rel}: operate 缺少 ${k}`);
      }
    }
    if (typeof data.verified !== 'boolean') {
      errors.push(`${rel}: operate 缺少布尔类型的 verified（true / false）`);
    }
    if (!isValidDate(data.verifiedAt, m[1], 'verifiedAt')) {
      errors.push(`${rel}: operate 缺少合法的 verifiedAt（YYYY-MM-DD，且不能晚于当天日期）`);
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
    if (!isValidDate(data.decidedAt, m[1], 'decidedAt')) {
      errors.push(`${rel}: decide 缺少合法的 decidedAt（YYYY-MM-DD，且不能晚于当天日期）`);
    }
  }

  if (raw.includes('[待核实')) {
    errors.push(`${rel}: 正文禁止残留 [待核实] 草稿占位符`);
  }

  const rawBody = raw.slice(m[0].length);
  if (/图\s*\d+[^\n]*\r?\n+\s*```(?:text|plain|ascii|)\r?\n/.test(rawBody)) {
    errors.push(`${rel}: 禁止使用文本代码块充当图，请改用 /diagrams/ 下的 SVG 或 Markdown 表格`);
  }
  const body = rawBody.replace(/```[\s\S]*?```/g, '');
  for (const phrase of BANNED_PHRASES) {
    if (body.includes(phrase)) errors.push(`${rel}: 正文禁止出现二手/审稿元话语「${phrase}」`);
  }
  if (BANNED_LATEX.test(body)) {
    errors.push(`${rel}: 正文禁止残留裸 LaTeX 源码，请改写为可读的 Markdown 或 SVG`);
  }
  if (kind !== 'decide' && BANNED_REVIEW_MARK.test(body)) {
    errors.push(`${rel}: ${kind} 正文禁止出现审稿等级记号（✓ / △）`);
  }
  const h2s = [...body.matchAll(/^##\s+(.+)$/gm)].map((x) => x[1].trim());
  if (kind === 'explain' && basename(file) !== 'appendix.md') {
    if (/^#{3,6}\s+/m.test(body)) {
      errors.push(`${rel}: explain 正文禁止出现三级及以上标题`);
    }
    if (h2s.length > 6) {
      errors.push(`${rel}: explain 二级标题过多 (${h2s.length} > 6)，请保持主线紧凑`);
    }
    const cjk = (rawBody.match(/[\u4e00-\u9fff]/g) || []).length;
    if (cjk > 1200) {
      errors.push(`${rel}: explain 正文汉字数 (${cjk}) 超过 1200 上限`);
    }
    const paras = body
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.trim())
      .filter((p) => p && !/^(?:<figure|\||[-*+]\s|\d+\.\s|#{1,6}\s|:::|>)/.test(p));
    const maxParaCjk = paras.reduce(
      (max, p) => Math.max(max, (p.match(/[\u4e00-\u9fff]/g) || []).length),
      0,
    );
    if (maxParaCjk > EXPLAIN_PARA_WARN_CJK) {
      warnings.push(`${rel}: 存在超长纯文本自然段 (${maxParaCjk} 字 > ${EXPLAIN_PARA_WARN_CJK}，建议按 Slide-Doc 拆段或表格化)`);
    }
  }
  if (kind === 'operate') checkH2(rel, 'operate', h2s, OPERATE_H2);
  if (kind === 'decide') checkH2(rel, 'decide', h2s, DECIDE_H2);
}

if (errors.length) {
  console.error('内容校验失败：');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}
if (warnings.length) {
  console.warn(`内容可读性提示（${warnings.length} 个文件含 >${EXPLAIN_PARA_WARN_CJK} 字文字墙，非阻断）：`);
  for (const w of warnings.slice(0, 10)) console.warn(' !', w);
  if (warnings.length > 10) console.warn(` ... 另有 ${warnings.length - 10} 个旧文档未展开`);
}
console.log(`内容校验通过：${files.length} 个文件`);
