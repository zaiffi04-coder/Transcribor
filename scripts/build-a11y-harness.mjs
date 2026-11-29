import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const distDir = resolve('apps/desktop/dist');
const entry = resolve(distDir, 'index.html');
const output = resolve('e2e/harness.html');

if (!existsSync(entry)) {
  throw new Error(`Missing ${entry}. Run npm run build:desktop first.`);
}

let html = readFileSync(entry, 'utf8');

// Remove module preload hints: everything is inlined into this harness.
html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>/gi, '');

const styleTags = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)];
for (const [tag] of styleTags) {
  const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
  if (!href) continue;
  const css = readFileSync(resolve(distDir, href), 'utf8');
  html = html.replace(tag, `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`);
}

const scriptTags = [
  ...html.matchAll(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi),
];
for (const [tag, src] of scriptTags) {
  const js = readFileSync(resolve(distDir, src), 'utf8');
  html = html.replace(tag, `<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>`);
}

if (!/<script type="module">/.test(html)) {
  throw new Error('Could not inline the built application script into the harness.');
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, html);
console.log(`Wrote ${output}`);
