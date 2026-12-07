// Failure injection (roadmap D27): reviewers time out, writers crash mid-append, two writers race, the
// judge cannot decide, the diff is empty. Each case must leave a verifiable ledger or say exactly why not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { append, verify } from '../lib/ledger.mjs';
import { planSha } from '../lib/plan-hash.mjs';
import { runReview } from '../lib/review-run.mjs';
import { runJudge } from '../lib/judge.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'bin', 'councilkit');
const PLAN = '# Plan: demo\n\n## Goal\nDemo.\n\n## Acceptance\n- works\n';
const SHA = planSha(PLAN);
const ACTOR = { role: 'cli', adapter: 'councilkit', model: null };
const f = (id, severity) => ({ id, anchor: 'Acceptance', category: 'testability', severity, claim: `claim ${id}` });

function workdir(t, config) {
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-failure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const slugDir = join(dir, '.councilkit', 'demo');
  mkdirSync(slugDir, { recursive: true });
  writeFileSync(join(slugDir, 'plan.md'), PLAN);
  if (config) writeFileSync(join(dir, 'councilkit.json'), JSON.stringify(config));
  const ledger = join(slugDir, 'ledger.jsonl');
  const cli = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8' });
  const add = (type, data = {}, actor = ACTOR) => append(ledger, { type, plan_sha: SHA, actor, data });
  const events = () => readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { dir, slugDir, ledger, lock: join(slugDir, 'ledger.lock'), cli, add, events };
}

test('failure: a reviewer that times out is recorded as verdict "error" and the chain verifies', async (t) => {
  const slow = { id: 'slow', adapter: 'command', command: [process.execPath, '-e', 'setInterval(() => {}, 1000)'], timeout_s: 1 };
  const w = workdir(t, { reviewers: [slow] });
  w.add('plan.created');
  const r = await runReview('demo', { root: w.dir });
  assert.equal(r.code, 1, r.err);
  assert.match(r.out, /slow: error \(.*timed out after 1 s\)/);
  const review = w.events().at(-1);
  assert.equal(review.type, 'review.submitted');
  assert.equal(review.data.verdict, 'error');
  assert.equal(review.data.error, 'adapter failed');
  assert.deepEqual(review.data.findings, []);
  assert.equal(w.cli('ledger', 'verify', '--slug', 'demo').status, 0);
});

test('failure: a crash mid-append leaves a truncated final line; repair removes only that line and says so', (t) => {
  const w = workdir(t);
  w.add('plan.created');
  w.add('round.opened', { round: 1 });
  const intact = readFileSync(w.ledger, 'utf8');
  writeFileSync(w.ledger, `${intact}{"v":1,"seq":3,"ts":"2026-`);
  assert.deepEqual(verify(w.ledger), { ok: false, line: 3, reason: 'truncated final line' });
  const v = w.cli('ledger', 'verify', '--slug', 'demo');
  assert.equal(v.status, 3);
  assert.match(v.stderr, /line 3: truncated final line/);

  assert.equal(w.cli('ledger', 'repair', '--slug', 'demo').status, 2); // --truncate-last is required
  const r = w.cli('ledger', 'repair', '--slug', 'demo', '--truncate-last');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'removed line 3 (truncated final line): "{\\"v\\":1,\\"seq\\":3,\\"ts\\":\\"2026-"\n');
  assert.equal(readFileSync(w.ledger, 'utf8'), intact);
  assert.match(w.cli('ledger', 'verify', '--slug', 'demo').stdout, /ok: 2 lines/);
  assert.equal(w.events().length, 2); // the repair itself records nothing in the ledger

  const again = w.cli('ledger', 'repair', '--slug', 'demo', '--truncate-last');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, 'ok: nothing to repair (2 lines)\n');
});

test('failure: repair refuses when the damage is anywhere but the last line', (t) => {
  const w = workdir(t);
  for (const n of [1, 2, 3]) w.add('round.opened', { round: n });
  const tampered = readFileSync(w.ledger, 'utf8').replace('"round":2', '"round":9');
  for (const text of [tampered, `${tampered}{"v":1,"seq":4`]) {
    writeFileSync(w.ledger, text);
    const r = w.cli('ledger', 'repair', '--slug', 'demo', '--truncate-last');
    assert.equal(r.status, 3);
    assert.match(r.stderr, /refusing to repair: line 2: hash mismatch/);
    assert.equal(r.stdout, '');
    assert.equal(readFileSync(w.ledger, 'utf8'), text);
  }
});

test('failure: a second writer gets a lock error and the ledger is untouched', (t) => {
  const w = workdir(t);
  w.add('plan.created');
  const before = readFileSync(w.ledger, 'utf8');
  const held = openSync(w.lock, 'wx'); // the first writer, mid-append
  try {
    const r = w.cli('ledger', 'append', '--slug', 'demo', '--type', 'round.opened', '--data', '{"round":1}');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ledger\.lock exists: another writer is using this ledger/);
    assert.throws(() => w.add('round.opened', { round: 1 }), /ledger\.lock exists/);
    assert.equal(readFileSync(w.ledger, 'utf8'), before);
    assert.equal(existsSync(w.lock), true); // the loser never removes a lock it does not hold
  } finally {
    closeSync(held);
    rmSync(w.lock);
  }
  assert.equal(w.cli('ledger', 'append', '--slug', 'demo', '--type', 'round.opened', '--data', '{"round":1}').status, 0);
});

test('failure: any command that appends reports a held lock as exit 1, not a stack trace', (t) => {
  const w = workdir(t);
  w.add('plan.created');
  const before = readFileSync(w.ledger, 'utf8');
  writeFileSync(join(w.slugDir, 'plan.md'), `${PLAN}\nChanged.\n`); // the gate blocks and appends gate.blocked
  const held = openSync(w.lock, 'wx');
  try {
    const r = w.cli('gate', 'review', '--slug', 'demo');
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /^councilkit: .*ledger\.lock exists: another writer is using this ledger/);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
    assert.equal(readFileSync(w.ledger, 'utf8'), before);
  } finally {
    closeSync(held);
    rmSync(w.lock);
  }
});

test('failure: the lock file is removed after a normal append and after a thrown error', (t) => {
  const w = workdir(t);
  w.add('plan.created');
  assert.equal(existsSync(w.lock), false);
  assert.throws(() => w.add('round.opened', { x: 1.5 }), TypeError); // thrown while the lock is held
  assert.equal(existsSync(w.lock), false);
  assert.equal(verify(w.ledger).ok, true);
  w.add('round.opened', { round: 1 });
  assert.equal(existsSync(w.lock), false);
});

test('failure: a needs-human ruling is recorded and blocks the review gate', async (t) => {
  const w = workdir(t);
  w.add('plan.created');
  const reviewer = { role: 'reviewer', adapter: 'replay', model: null };
  w.add('review.submitted', { reviewer: 'a', round: 1, verdict: 'changes', findings: [f('F1', 'blocker')] }, reviewer);
  w.add('review.submitted', { reviewer: 'b', round: 1, verdict: 'approve', findings: [f('F1', 'minor')] }, reviewer);
  const reason = 'Product decision.';
  const adapter = { name: 'fake', async run() { return { ok: true, json: { rulings: [{ key: 'Acceptance|testability', ruling: 'needs-human', reason }] }, raw: '', exit: 0 }; } };
  const r = await runJudge('demo', 1, { root: w.dir, adapter });
  assert.equal(r.code, 0, r.err);
  assert.equal(w.events().at(-1).data.ruling, 'needs-human');
  const gate = w.cli('gate', 'review', '--slug', 'demo');
  assert.equal(gate.status, 2);
  assert.match(gate.stderr, /judge needs a human on Acceptance\|testability: Product decision\./);
});

test('failure: an empty diff (0 changed lines) selects tier 1 and warns', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-failure-git-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).status, 0);
  git('init', '-q');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'base');
  const cli = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8' });
  for (const args of [['panel', '--base', 'HEAD'], ['panel', '--base', 'HEAD', '--json']]) {
    const r = cli(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /warning: 0 changed lines since HEAD; the panel has nothing to review/);
  }
  assert.match(cli('panel', '--base', 'HEAD').stdout, /^0 changed lines, tier 1: /);
  assert.equal(JSON.parse(cli('panel', '--base', 'HEAD', '--json').stdout).tier, 1);
});
