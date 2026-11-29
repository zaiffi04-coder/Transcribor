import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const distDir = resolve('apps/desktop/dist');
const entry = resolve(distDir, 'index.html');
const output = resolve('e2e/harness.html');
const scriptOutput = resolve('e2e/harness.js');

if (!existsSync(entry)) {
  throw new Error(`Missing ${entry}. Run npm run build:desktop first.`);
}

let html = readFileSync(entry, 'utf8');

// Remove module preload hints: the bundle is emitted as one classic script.
html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>/gi, '');

const styleTags = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)];
for (const [tag] of styleTags) {
  const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
  if (!href) continue;
  const css = readFileSync(resolve(distDir, href), 'utf8');
  html = html.replace(tag, `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`);
}

// Vite emits one deferred ESM chunk. It has no imports after bundling, so it can
// be written as a classic external script next to the harness. Classic scripts
// load from file:// in Chromium; inline or module scripts do not reliably.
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
  throw new Error('The built bundle still has module imports; a classic script will not run.');
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(scriptOutput, scripts.join('\n;\n'));
html = html.replace('</body>', '<script src="harness.js"></script>\n  </body>');
writeFileSync(output, html);
console.log(`Wrote ${output} and ${scriptOutput}`);
