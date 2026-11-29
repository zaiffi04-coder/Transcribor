#!/usr/bin/env node
/**
 * Run the objective XIAS gates against the built, self-contained UI harness.
 * The kit is a pinned devDependency so CI and local runs measure the same code.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const harness = resolve('e2e/harness.html');
if (!existsSync(harness)) {
  throw new Error(`Missing ${harness}. Run npm run build:a11y-harness first.`);
}

const kitScripts = process.env.UIX_SKILLS_DIR
  ? resolve(process.env.UIX_SKILLS_DIR)
  : resolve('node_modules/ux-ui-agent-skills/scripts');
if (!existsSync(kitScripts)) {
  throw new Error(`Missing XIAS scripts at ${kitScripts}. Install ux-ui-agent-skills.`);
}

const env = { ...process.env, DS_REQUIRE_BROWSER: '1' };
const gates = [
  ['States, light', process.execPath, [resolve(kitScripts, 'verify_states.mjs'), harness]],
  ['States, dark', process.execPath, [resolve(kitScripts, 'verify_states.mjs'), '--dark', harness]],
  ['axe, light', process.execPath, [resolve(kitScripts, 'axe_audit.mjs'), harness]],
  ['axe, dark', process.execPath, [resolve(kitScripts, 'axe_audit.mjs'), '--dark', harness]],
  ['Responsive', process.execPath, [resolve(kitScripts, 'verify_responsive.mjs'), harness]],
  ['Mobile-first', process.execPath, [resolve(kitScripts, 'verify_mobile_first.mjs'), harness]],
  ['Focus trap', process.execPath, [resolve(kitScripts, 'verify_focustrap.mjs'), harness, '--open=#ts-model-manager-button']],
  ['Keyboard', process.execPath, [resolve(kitScripts, 'verify_keyboard.mjs'), harness]],
  ['Reduced motion', process.execPath, [resolve(kitScripts, 'verify_reduced_motion.mjs'), harness]],
  ['Slop tells, light', process.execPath, [resolve(kitScripts, 'slop_tells.mjs'), '--strict', harness]],
  ['Slop tells, dark', process.execPath, [resolve(kitScripts, 'slop_tells.mjs'), '--strict', '--dark', harness]],
  ['No native select', 'python3', [resolve(kitScripts, 'lint_native_select.py'), 'packages/ui/src', 'apps/desktop/src', 'apps/mobile/src']],
  ['No emoji or banned dashes', 'python3', [resolve(kitScripts, 'check_no_emoji.py'), 'packages/ui/src', 'apps/desktop/src', 'apps/mobile/src', 'e2e']],
];

let failed = 0;
for (const [name, command, args] of gates) {
  process.stdout.write(`\n=== ${name} ===\n`);
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.error) {
    console.error(result.error.message);
    failed += 1;
  } else if (result.status !== 0) {
    console.error(`${name}: FAIL (exit ${result.status})`);
    failed += 1;
  } else {
    console.log(`${name}: PASS`);
  }
}

if (failed > 0) {
  console.error(`\n${failed}/${gates.length} design gates failed.`);
  process.exit(1);
}
console.log(`\n${gates.length}/${gates.length} design gates passed.`);
