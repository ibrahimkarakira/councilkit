import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from '../lib/ledger.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const VERSION = '0.1.0';

test('marketplace.json lists the plugin from the repo root under the plugin name', () => {
  const market = json('.claude-plugin/marketplace.json');
  const plugin = json('.claude-plugin/plugin.json');
  assert.equal(market.name, 'councilkit');
  assert.equal(typeof market.owner?.name, 'string');
  assert.equal(typeof market.description, 'string'); // validate warns (and --strict fails) without it
  assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [[plugin.name, './']]);
});

test('plugin.json, package.json and CHANGELOG agree on the release version', () => {
  assert.equal(json('.claude-plugin/plugin.json').version, VERSION);
  assert.equal(json('package.json').version, VERSION);
  const changelog = read('CHANGELOG.md');
  assert.match(changelog, new RegExp(`^## \\[${VERSION.replaceAll('.', '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm'));
  assert.match(changelog, new RegExp(`^\\[${VERSION.replaceAll('.', '\\.')}\\]: .*councilkit--v${VERSION.replaceAll('.', '\\.')}$`, 'm'));
});

test('docs/ledger.md example is the fixture ledger and verifies', (t) => {
  const block = read('docs/ledger.md').replace(/\r/g, '').match(/```jsonl\n([\s\S]*?)```/);
  assert.ok(block, 'docs/ledger.md has a ```jsonl block');
  assert.equal(block[1], read('fixtures/ledger-ok.jsonl').replace(/\r/g, ''));
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-docs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'ledger.jsonl'), block[1]);
  assert.deepEqual(verify(join(dir, 'ledger.jsonl')), { ok: true, line: 5, reason: null });
});
