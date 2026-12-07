// Generic command adapter (roadmap D21): any CLI that reads a prompt on stdin and prints JSON on stdout.
// The fake CLIs are `node -e <script>`, so they need no shell. Run on Windows only so far; Linux and
// macOS are [UNCLEAR] until the Docker and macOS runs are repeated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCommandAdapter, MAX_OUTPUT } from '../lib/adapters/command.mjs';
import { getAdapter } from '../lib/adapters/index.mjs';
import { exec } from '../lib/adapters/spawn.mjs';
import { killTree } from '../lib/build.mjs';
import { loadConfig, ConfigError } from '../lib/config.mjs';
import { PLAN_REVIEW_SCHEMA } from '../lib/review-run.mjs';

const sha = (s) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;
const fake = (script) => ({ adapter: 'command', command: [process.execPath, '-e', script] });
const run = (cfg, request = {}) => createCommandAdapter(cfg).run({ role: 'reviewer', prompt: 'hello', schema: null, cwd: process.cwd(), ...request });

// Echoes the prompt back inside a findings reply and writes a marker to stderr.
const ECHO = `let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{process.stderr.write('STDERR-MARKER');
process.stdout.write(JSON.stringify({findings:[],prompt:s}))})`;

test('a fake CLI printing valid JSON yields ok:true, the prompt arrives on stdin, stderr is kept as a SHA only', async () => {
  const r = await run(fake(ECHO), { schema: PLAN_REVIEW_SCHEMA });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.json, { findings: [], prompt: 'hello' });
  assert.equal(r.exit, 0);
  assert.equal(r.stderr_sha256, sha('STDERR-MARKER'));
  assert.doesNotMatch(JSON.stringify(r), /STDERR-MARKER/);
});

test('output over 1 MB yields ok:false and "output too large"', async () => {
  const r = await run(fake(`process.stdout.write('x'.repeat(${MAX_OUTPUT + 1}))`));
  assert.equal(r.ok, false);
  assert.match(r.error, /output too large/);
});

test('a command string in config is rejected at config load', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-command-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'councilkit.json'), JSON.stringify({ reviewers: [{ id: 'second', adapter: 'command', command: 'my-review-cli --json' }] }));
  assert.throws(() => loadConfig(dir), (e) => e instanceof ConfigError && /adapter command must be an argv array, not a shell string/.test(e.message));
});

test('a reply that does not match the request schema yields ok:false naming the path', async () => {
  const r = await run(fake(`process.stdout.write(JSON.stringify({findings:[{id:'F1'}]}))`), { schema: PLAN_REVIEW_SCHEMA });
  assert.equal(r.ok, false);
  assert.match(r.error, /findings\[0\]\.anchor is required/);
});

test('non-JSON stdout, a non-zero exit and a missing binary each yield ok:false', async () => {
  assert.match((await run(fake(`process.stdout.write('not json')`))).error, /reply is not JSON/);
  const bad = await run(fake(`process.stderr.write('secret');process.exit(3)`));
  assert.equal(bad.exit, 3);
  assert.match(bad.error, /exited with code 3/);
  assert.doesNotMatch(bad.error, /secret/);
  assert.match((await run({ adapter: 'command', command: ['councilkit-no-such-cli-xyz'] })).error, /could not start/);
});

test('a CLI writing several MB past maxOutput is killed exactly once', async () => {
  let kills = 0;
  const kill = (child) => { kills += 1; killTree(child); };
  const r = await exec(process.execPath, ['-e', `process.stdout.write('x'.repeat(${8 * MAX_OUTPUT}))`], { input: '', timeoutMs: 30000, maxOutput: MAX_OUTPUT, kill });
  assert.equal(r.stopped, 'too large');
  assert.equal(kills, 1);
});

test('a Windows .cmd shim named by path yields ok:false "could not start", not a rejection', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-command-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shim = join(dir, 'review-cli.cmd');
  writeFileSync(shim, '@echo {}\r\n');
  const r = await run({ adapter: 'command', command: [shim] });
  assert.equal(r.ok, false);
  assert.match(r.error, /could not start .*review-cli\.cmd: EINVAL/);
});

test('a CLI that runs past timeout_s is killed and yields ok:false', async () => {
  const r = await run(fake('setInterval(() => {}, 1000)'), { timeout_s: 1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /timed out after 1 s/);
});

test('getAdapter returns the command adapter', () => {
  assert.equal(getAdapter(fake('')).name, 'command');
});

test('the example script in docs/adapters.md works as a reviewer', async (t) => {
  const doc = readFileSync(new URL('../docs/adapters.md', import.meta.url), 'utf8');
  const script = doc.match(/```js\n([\s\S]*?)```/)[1];
  assert.ok(script.trimEnd().split('\n').length <= 15, 'the example stays at 15 lines or fewer');
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-example-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'review-cli.mjs');
  writeFileSync(file, script);
  const r = await run({ adapter: 'command', command: [process.execPath, file] }, { prompt: 'Plan: TODO write tests', schema: PLAN_REVIEW_SCHEMA });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.json.findings.length, 1);
  assert.equal(r.json.findings[0].severity, 'major');
});
