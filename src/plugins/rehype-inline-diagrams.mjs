// 构建期把 public/diagrams/*.svg 内联进正文，让 SVG 的颜色跟随 Starlight 的 data-theme。
// 每张图的 id、style 都加 data-diagram-id 前缀，同页多图互不干扰。
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const PUBLIC = join(process.cwd(), 'public');
const DIAGRAMS = join(PUBLIC, 'diagrams') + sep;
const RAW_IMG = /<img\b[^>]*\bsrc=(["'])(\/diagrams\/[^"']+\.svg)\1[^>]*\/?>/g;
const DARK_MEDIA = /^@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)$/;
const LIGHT_PREFIX = (n) => `[data-diagram-id="d${n}"] `;
const DARK_PREFIX = (n) => `:root[data-theme='dark'] [data-diagram-id="d${n}"] `;

const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function readSvg(src) {
  const file = normalize(join(PUBLIC, src));
  if (!file.startsWith(DIAGRAMS) || !existsSync(file)) return null;
  const m = readFileSync(file, 'utf8').match(/<svg[\s\S]*<\/svg>/);
  return m ? m[0] : null;
}

// 把 SVG 内的 id 引用整体加前缀：id=、url(#x)、href="#x"（含 xlink:href）、aria-labelledby/describedby。
function scopeIds(svg, p) {
  const ids = [...new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))];
  for (const id of ids) {
    const x = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nid = `${p}-${id}`;
    svg = svg
      .replace(new RegExp(`(\\s)id="${x}"`, 'g'), `$1id="${nid}"`)
      .replace(new RegExp(`url\\(#${x}\\)`, 'g'), `url(#${nid})`)
      .replace(new RegExp(`href="#${x}"`, 'g'), `href="#${nid}"`);
  }
  return svg.replace(/aria-(labelledby|describedby)="([^"]*)"/g, (_, attr, val) =>
    `aria-${attr}="${val.split(/\s+/).map((t) => (ids.includes(t) ? `${p}-${t}` : t)).join(' ')}"`,
  );
}

function matchBrace(s, open) {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return j;
  }
  return s.length;
}

// 顶层规则逐个处理：暗色 @media 展开为 :root[data-theme='dark'] 前缀规则；其它 @ 规则（@keyframes 等）原样保留。
function scopeRules(css, n, dark = true) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = (text, pre, darkPre) => {
    let out = '';
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const prelude = text.slice(i, open).trim();
      const close = matchBrace(text, open);
      const body = text.slice(open + 1, close);
      i = close + 1;
      if (DARK_MEDIA.test(prelude)) {
        if (darkPre) out += rules(body, darkPre, null);
      } else if (prelude.startsWith('@')) {
        out += `${prelude}{${body}}`;
      } else {
        const sel = prelude.split(',').map((s) => pre + s.trim()).join(',');
        out += `${sel}{${body}}`;
      }
    }
    return out;
  };
  return rules(css, LIGHT_PREFIX(n), dark ? DARK_PREFIX(n) : null);
}

function inlineSvg(svg, n, label) {
  const p = `d${n}`;
  let s = scopeIds(svg, p);
  s = s.replace(/<style>([\s\S]*?)<\/style>/g, (_, css) => `<style>${scopeRules(css, n)}</style>`);
  s = s.replace(/<svg\b/, `<svg data-diagram-id="${p}"`);
  return `<button type="button" class="atlas-diagram-btn" aria-label="放大查看：${label}">${s}</button>`;
}

// Sätteri HAST 插件：每次调用返回独立实例，计数器按文档隔离。
export function createSatteriPlugin() {
  let n = 0;
  // alt 来自 Markdown/HTML 属性，已是属性安全文本；SVG <title> 需要转义。
  const make = (src, alt) => {
    const svg = readSvg(src);
    if (!svg) return null;
    const title = svg.match(/<title[^>]*>([^<]*)<\/title>/);
    const label = alt || (title ? escAttr(title[1]) : src);
    return inlineSvg(svg, n++, label);
  };
  return {
    name: 'atlas-inline-diagrams',
    // 原始 HTML 中的 <img>（如 figure 块）。
    raw(node) {
      const next = node.value.replace(RAW_IMG, (whole, _q, src) => {
        const alt = whole.match(/\balt="([^"]*)"/);
        return make(src, alt?.[1]) ?? whole;
      });
      return next === node.value ? undefined : { type: 'raw', value: next };
    },
    // Markdown 解析出的 <img>。
    element: {
      filter: ['img'],
      visit(node) {
        const src = node.properties?.src;
        if (typeof src !== 'string' || !/^\/diagrams\/.+\.svg$/.test(src)) return;
        const html = make(src, node.properties.alt);
        return html ? { type: 'raw', value: html } : undefined;
      },
    },
  };
}

// Astro integration：在 Sätteri 处理器的 hastPlugins 中注册插件，无需 @astrojs/markdown-remark。
export default function atlasInlineDiagrams() {
  return {
    name: 'atlas-inline-diagrams',
    hooks: {
      'astro:config:setup': ({ config }) => {
        config.markdown?.processor?.options?.hastPlugins?.push(() => createSatteriPlugin());
      },
    },
  };
}
