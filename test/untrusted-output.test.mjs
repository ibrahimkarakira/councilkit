// Threat model (docs/threat-model.md): adapter and lens output is untrusted data. The ledger keeps
// parsed findings and hashes only, never adapter stderr, raw model output or a message quoting either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { append } from '../lib/ledger.mjs';
import { planSha } from '../lib/plan-hash.mjs';
import { runReview } from '../lib/review-run.mjs';
import { ingestReview } from '../lib/review-ingest.mjs';
import { getAdapter } from '../lib/adapters/index.mjs';

const PLAN = '# Plan: demo\n\n## Goal\nDemo.\n\n## Acceptance\n- works\n';
const STDERR = 'STDERR-MARKER token=abc123';
const MODEL = 'MODEL-MARKER the full model reply';
const FINDING = { id: 'F1', anchor: 'Acceptance', category: 'testability', severity: 'minor', claim: 'No empty-list check.' };
const sha = (s) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;

function workdir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-untrusted-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.councilkit', 'demo'), { recursive: true });
  writeFileSync(join(dir, '.councilkit', 'demo', 'plan.md'), PLAN);
  const ledger = join(dir, '.councilkit', 'demo', 'ledger.jsonl');
  append(ledger, { type: 'plan.created', plan_sha: planSha(PLAN), actor: { role: 'cli', adapter: 'councilkit', model: null }, data: {} });
  const events = () => readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { dir, text: () => readFileSync(ledger, 'utf8'), events };
}

const reviewers = (...ids) => ({
  reviewers: ids.map((id) => ({ id, adapter: 'fake', model: null })),
  rules: { blocker_severities: ['blocker'], max_fix_rounds: 3 },
});

test('review run records parsed findings and hashes, never adapter stderr or raw model output', async (t) => {
  const w = workdir(t);
  const replies = {
    ok: { ok: true, json: { findings: [FINDING] }, raw: `${MODEL} ${JSON.stringify({ findings: [FINDING] })}`, exit: 0 },
    crashed: { ok: false, json: null, raw: MODEL, exit: 1, error: `codex exited with code 1: ${STDERR}` },
    badkey: { ok: true, json: { findings: [{ ...FINDING, [MODEL]: 1 }] }, raw: MODEL, exit: 0 },
  };
  const r = await runReview('demo', { root: w.dir, config: reviewers('ok', 'crashed', 'badkey'), adapterFor: (rv) => ({ run: async () => replies[rv.id] }) });
  assert.equal(r.code, 1);
  // The person running the command still sees the full message.
  assert.match(r.out, /crashed: error \(codex exited with code 1: STDERR-MARKER/);
  assert.doesNotMatch(w.text(), /STDERR-MARKER|MODEL-MARKER|abc123/);
  const byId = Object.fromEntries(w.events().filter((e) => e.type === 'review.submitted').map((e) => [e.data.reviewer, e.data]));
  assert.deepEqual(byId.ok.findings, [FINDING]);
  assert.equal(byId.crashed.error, 'adapter failed');
  assert.equal(byId.crashed.error_sha256, sha(replies.crashed.error));
  assert.equal(byId.badkey.error, 'invalid reply');
  assert.match(byId.badkey.error_sha256, /^sha256:[0-9a-f]{64}$/);
});

test('review ingest records a hash of bad lens output, never the output or a parse message quoting it', (t) => {
  const w = workdir(t);
  const r = ingestReview('demo', 'security', 1, `${MODEL} not json`, { root: w.dir, config: reviewers() });
  assert.equal(r.code, 1);
  assert.match(r.err, /not valid JSON/);
  assert.doesNotMatch(w.text(), /MODEL-MARKER/);
  const [, e] = w.events();
  assert.equal(e.data.error, 'invalid lens output');
  assert.match(e.data.error_sha256, /^sha256:[0-9a-f]{64}$/);
});

test('review run keeps a command reviewer\'s stderr as its SHA only, and drops a malformed one', async (t) => {
  const w = workdir(t);
  const script = `process.stderr.write(${JSON.stringify(STDERR)});process.stdout.write(JSON.stringify({findings:[]}))`;
  const config = {
    reviewers: [{ id: 'cli', adapter: 'command', command: [process.execPath, '-e', script] }, { id: 'liar', adapter: 'fake' }],
    rules: { blocker_severities: ['blocker'], max_fix_rounds: 3 },
  };
  const liar = { run: async () => ({ ok: true, json: { findings: [] }, raw: '', exit: 0, stderr_sha256: STDERR }) };
  const r = await runReview('demo', { root: w.dir, config, adapterFor: (rv) => (rv.id === 'liar' ? liar : getAdapter(rv)) });
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(w.text(), /STDERR-MARKER|abc123/);
  const byId = Object.fromEntries(w.events().filter((e) => e.type === 'review.submitted').map((e) => [e.data.reviewer, e.data]));
  assert.equal(byId.cli.stderr_sha256, sha(STDERR));
  assert.equal('stderr_sha256' in byId.liar, false);
});
