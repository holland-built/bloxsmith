import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseAst } from '../ui/node_modules/rolldown/dist/parse-ast-index.mjs';

// A local supplement to bundle-budget.spec.ts, using that test's unchanged
// budget. This counts built static imports plus the chunks rendered by the
// initial quick-job screen. The browser test still measures actual downloads.
// Run `node --test tests/check-bundle-size.mjs` after the UI build. The filename
// deliberately stays outside Playwright's *.spec / *.test discovery patterns.
const assets = fileURLToPath(new URL('../ui/dist/assets/', import.meta.url));
const files = readdirSync(assets);
const chunk = (name) => {
  const matches = files.filter((f) => f.startsWith(`${name}-`) && f.endsWith('.js'));
  assert.equal(matches.length, 1, `Expected one built ${name} chunk; run npm run build first`);
  return resolve(assets, matches[0]);
};
function imports(roots) {
  const seen = new Set();
  function visit(path) {
    if (seen.has(path)) return;
    seen.add(path);
    for (const node of parseAst(readFileSync(path, 'utf8')).body) {
      if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source?.value.endsWith('.js')) {
        visit(resolve(dirname(path), node.source.value));
      }
    }
  }
  roots.forEach(visit);
  return [...seen];
}
const bytes = (paths) => paths.reduce((n, p) => n + statSync(p).size, 0);
const spec = readFileSync(new URL('./bundle-budget.spec.ts', import.meta.url), 'utf8');
const match = spec.match(/const BUDGET_BYTES = (\d+) \* 1024/);
assert.ok(match, 'Read the existing budget, never introduce a second limit');
const budget = Number(match[1]) * 1024;

test('built quick-job imports fit the existing browser download budget', (t) => {
  const initial = imports(['index', 'AutomatePage', 'Wizard', 'AutomateRecent'].map(chunk));
  const total = bytes(initial);
  t.diagnostic(`${total} B / ${budget} B; ${budget - total} B remaining`);
  assert.ok(total <= budget, initial.map((p) => `${statSync(p).size} ${p}`).join('\n'));
  assert.ok(!initial.includes(chunk('charts')), 'Charts must stay off the quick-job route');
  assert.ok(!initial.includes(chunk('Automate')), 'Job forms load when Where opens');
});

test('built entry and Provision imports still fit the existing budget', (t) => {
  const provision = imports(['index', 'Provision'].map(chunk));
  const total = bytes(provision);
  t.diagnostic(`${total} B / ${budget} B; ${budget - total} B remaining`);
  assert.ok(total <= budget, provision.map((p) => `${statSync(p).size} ${p}`).join('\n'));
  assert.ok(!provision.includes(chunk('charts')), 'Charts must stay out of Provision imports');
});

test('the wizard stays out of the eager entry and Provision imports', (t) => {
  for (const name of ['index', 'Provision']) {
    assert.ok(!imports([chunk(name)]).includes(chunk('Wizard')), `${name} eagerly imports Wizard`);
  }
  t.diagnostic(`Provision chunk: ${statSync(chunk('Provision')).size} B; no eager Wizard dependency`);
});
