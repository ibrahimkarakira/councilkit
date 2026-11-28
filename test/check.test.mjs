import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listMjs, lint, findTerms, readTerms, workflowFiles, privateTerms, TERMS_ENV } from '../scripts/check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function tempTree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-check-'));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

test('listMjs finds .mjs files recursively and skips node_modules and .git', (t) => {
  const dir = tempTree({
    'a.mjs': '',
    'sub/b.mjs': '',
    'c.js': '',
    'node_modules/x/d.mjs': '',
    '.git/e.mjs': '',
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const found = listMjs(dir).map((f) => f.slice(dir.length + 1).replaceAll('\\', '/')).sort();
  assert.deepEqual(found, ['a.mjs', 'sub/b.mjs']);
});

test('lint passes on valid files and names the file with a syntax error', (t) => {
  const dir = tempTree({ 'ok.mjs': 'export const x = 1;\n', 'bad.mjs': 'export const = ;\n' });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const errors = [];
  assert.deepEqual(lint([join(dir, 'ok.mjs')], (e) => errors.push(e)), []);
  const failed = lint(listMjs(dir), (e) => errors.push(e));
  assert.equal(failed.length, 1);
  assert.match(failed[0], /bad\.mjs$/);
  assert.match(errors.join(''), /SyntaxError/);
});

test('plugin manifest is named councilkit and no marketplace file is shipped', () => {
  const manifest = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'councilkit');
  assert.equal(manifest.license, 'Apache-2.0');
  assert.equal(existsSync(join(root, '.claude-plugin', 'marketplace.json')), false);
});

test('--docker runs the full suite per image, then the e2e test with --network none', async () => {
  const { dockerRuns } = await import('../scripts/check.mjs');
  const runs = dockerRuns('/repo');
  const offline = runs.filter((args) => args.join(' ').includes('--network none'));
  assert.ok(offline.length >= 1);
  for (const args of offline) assert.deepEqual(args.slice(-3), ['node', '--test', 'test/e2e.test.mjs']);
  assert.ok(runs.some((args) => args.at(-1) === '--test'), 'the full suite still runs in Docker');
});

test('readTerms ignores blank lines and # comments; findTerms names file and line, case-insensitively', (t) => {
  const dir = tempTree({
    'a.md': 'clean\nmentions Zebra-Quartz here\n',
    'sub/b.txt': 'nothing\n',
    'node_modules/x.md': 'zebra-quartz\n',
    '.councilkit/demo/plan.md': 'zebra-quartz\n',
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(readTerms('# private\n\nzebra-quartz\n  other  \n'), ['zebra-quartz', 'other']);
  // The term itself is never printed, only its position in the list (comments and blank lines not counted).
  assert.deepEqual(findTerms(dir, ['nope', 'zebra-quartz']), [{ file: 'a.md', line: 2, term: 2 }]);
});

test('workflowFiles lists anything under .github/workflows and nothing else', (t) => {
  const dir = tempTree({ '.github/ISSUE_TEMPLATE/bug.md': '' });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(workflowFiles(dir), []);
  mkdirSync(join(dir, '.github', 'workflows'));
  writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  assert.deepEqual(workflowFiles(dir), ['.github/workflows/ci.yml']);
  assert.deepEqual(workflowFiles(root), [], 'this repository runs no workflows');
});

test('privateTerms fails closed: env var unset, file missing, or file inside the repo', (t) => {
  const dir = tempTree({ 'a.md': 'zebra-quartz\n', 'terms.txt': 'zebra-quartz\n' });
  const outside = tempTree({ 'terms.txt': 'zebra-quartz\n', 'clean.txt': 'other\n' });
  t.after(() => [dir, outside].forEach((d) => rmSync(d, { recursive: true, force: true })));
  const run = (env, at = dir) => {
    const lines = [];
    return { ok: privateTerms(at, env, (l) => lines.push(l)), text: lines.join('\n') };
  };
  let r = run({});
  assert.equal(r.ok, false);
  assert.match(r.text, new RegExp(`${TERMS_ENV} is not set`));
  r = run({ [TERMS_ENV]: join(outside, 'missing.txt') });
  assert.equal(r.ok, false);
  assert.match(r.text, /cannot read/);
  r = run({ [TERMS_ENV]: join(dir, 'terms.txt') });
  assert.equal(r.ok, false);
  assert.match(r.text, /inside the repository/);
  r = run({ [TERMS_ENV]: join(outside, 'terms.txt') });
  assert.equal(r.ok, false);
  assert.match(r.text, /a\.md:1 matches term 1/);
  assert.doesNotMatch(r.text, /zebra-quartz/);
  r = run({ [TERMS_ENV]: join(outside, 'clean.txt') });
  assert.equal(r.ok, true, r.text);
});
