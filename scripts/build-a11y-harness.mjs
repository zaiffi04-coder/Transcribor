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

// Vite emits one deferred ESM chunk. It has no imports after bundling, so it can
// be inlined as a classic script at the end of <body>. This keeps the harness
// working from file:// for both Playwright and the XIAS render gates.
const scriptTags = [
  ...html.matchAll(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi),
];
const scripts = [];
for (const [tag, src] of scriptTags) {
  scripts.push(readFileSync(resolve(distDir, src), 'utf8'));
  html = html.replace(tag, '');
}

if (scripts.length === 0) {
  throw new Error('Could not inline the built application script into the harness.');
}
if (/^\s*(import|export)\b/m.test(scripts.join('\n'))) {
  throw new Error('The built bundle still has module imports; a classic inline script will not run.');
}

const inlined = scripts
  .map((js) => `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`)
  .join('\n');
html = html.replace('</body>', `${inlined}\n  </body>`);

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, html);
console.log(`Wrote ${output}`);
