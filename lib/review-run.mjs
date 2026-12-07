// Cross-model plan review (roadmap D12): check the review gate, ask every reviewer in councilkit.json
// about the plan in parallel, and record one review.submitted per reviewer, bound to the plan hash.
// A reviewer whose adapter fails or whose reply is not a valid findings object is still recorded, as
// verdict "error" with no findings, so a bad review is evidence and never silently dropped. The ledger keeps
// only parsed findings, a fixed error reason and a hash of the full error message (errorData).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalisePlan } from './plan-hash.mjs';
import { append } from './ledger.mjs';
import { SEVERITIES } from './findings.mjs';
import { loadConfig, ConfigError } from './config.mjs';
import { getAdapter } from './adapters/index.mjs';
import { keptStderr } from './adapters/command.mjs';
import { files, readPlan, load, lastAnchor, checkReview, GateInputError } from './gate.mjs';
import { checkFindings, errorData } from './review-ingest.mjs';
import { roundGroups } from './judge.mjs';
import { latestRound, roundCap } from './rounds.mjs';

export const TARGETS = ['plan'];
export const PLAN_REVIEW_SCHEMA = Object.freeze({
  type: 'object',
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'anchor', 'category', 'severity', 'claim'],
        properties: {
          id: { type: 'string' }, anchor: { type: 'string' }, category: { type: 'string' },
          severity: { enum: SEVERITIES }, claim: { type: 'string' }, evidence: { type: 'string' },
        },
      },
    },
  },
});
const GATE_ACTOR = Object.freeze({ role: 'gate', adapter: 'councilkit', model: null });
const ROUND_ACTOR = Object.freeze({ role: 'cli', adapter: 'councilkit', model: null });
const PROMPT_FILE =join(dirname(fileURLToPath(import.meta.url)), '..', 'prompts', 'plan-review.md');

// The plan travels inside one JSON block, with backticks escaped so plan text cannot close the fence.
// The reviewer id is in the prompt so two reviewers on the same adapter get distinct requests.
export function planReviewRequest(id, plan, template = readFileSync(PROMPT_FILE, 'utf8')) {
  const json = JSON.stringify({ reviewer: id, plan: normalisePlan(plan) }, null, 2).replace(/`/g, '\\u0060');
  return { role: 'reviewer', prompt: `${template.trimEnd()}\n\n\`\`\`json\n${json}\n\`\`\`\n`, schema: PLAN_REVIEW_SCHEMA };
}

// "1 blocker, 2 minor" or "0 findings".
export const counts = (findings) => {
  const by = Object.groupBy(findings, (f) => f.severity);
  return Object.entries(by).map(([s, list]) => `${list.length} ${s}`).join(', ') || '0 findings';
};

async function ask(reviewer, request, root, adapterFor) {
  try {
    return await adapterFor(reviewer).run({ ...request, cwd: root, timeout_s: reviewer.timeout_s ?? 600 });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// { findings } or { error, reason }: `reason` is the fixed text the ledger keeps (see errorData).
function readReply(reply) {
  if (!reply?.ok) return { error: reply?.error ?? 'no reply', reason: 'adapter failed' };
  if (!Array.isArray(reply.json?.findings)) return { error: 'reply must be a JSON object with a findings array', reason: 'invalid reply' };
  try {
    return { findings: checkFindings(reply.json.findings) };
  } catch (e) {
    return { error: e.message, reason: 'invalid reply' };
  }
}

// { code, out, err }: 0 recorded, 1 recorded with at least one verdict "error", 2 blocked gate, fix-round
// cap reached (one gate.blocked appended, see rounds.mjs) or bad input (no adapter called), 3 broken
// ledger. A new round appends round.opened before any reviewer is asked. `round` defaults to one past the highest round recorded
// since the plan of record. `config` and `adapterFor` are injectable for tests.
export async function runReview(slug, { target = 'plan', round, root = '.', config, adapterFor = getAdapter } = {}) {
  if (!TARGETS.includes(target)) throw new GateInputError(`--target must be one of ${TARGETS.join(', ')}`);
  const f = files(slug, root);
  const plan = readPlan(f.plan);
  const { broken, events, expected: sha, reason } = checkReview(slug, { root });
  if (broken) return broken;
  if (reason) return { code: 2, out: '', err: `councilkit: review run blocked: ${reason}\n` };
  let cfg = config;
  try {
    cfg ??= loadConfig(root);
  } catch (e) {
    if (e instanceof ConfigError) throw new GateInputError(e.message);
    throw e;
  }
  const since = events.slice(lastAnchor(events) + 1);
  const cap = roundCap(since, sha, cfg.rules, slug);
  if (cap) {
    append(f.ledger, { type: 'gate.blocked', plan_sha: sha, actor: { ...GATE_ACTOR }, data: { gate: 'review', ...cap.data, expected: sha, got: sha } });
    return { code: 2, out: '', err: `councilkit: review run blocked: ${cap.message}\n` };
  }
  const n = round ?? 1 + latestRound(since);
  if (!since.some((e) => e.type === 'round.opened' && e.data.round === n)) {
    append(f.ledger, { type: 'round.opened', plan_sha: sha, actor: { ...ROUND_ACTOR }, data: { round: n, target } });
  }

  const replies = await Promise.all(cfg.reviewers.map((r) => ask(r, planReviewRequest(r.id, plan), root, adapterFor)));
  const blocking = new Set(cfg.rules.blocker_severities);
  const lines = [`round ${n}`];
  let errors = 0;
  cfg.reviewers.forEach((r, i) => {
    const { findings, error, reason } = readReply(replies[i]);
    const verdict = error ? 'error' : findings.some((x) => blocking.has(x.severity)) ? 'changes' : 'approve';
    // The command adapter hashes stderr; only a well-formed hash reaches the ledger, never the text.
    const data = { reviewer: r.id, target, round: n, verdict, findings: findings ?? [], ...(error ? errorData(reason, error) : {}), ...keptStderr(replies[i]) };
    append(f.ledger, { type: 'review.submitted', plan_sha: sha, actor: { role: 'reviewer', adapter: r.adapter, model: r.model ?? null }, data });
    if (error) errors += 1;
    lines.push(error ? `${r.id}: error (${error})` : `${r.id}: ${verdict} (${counts(findings)})`);
  });

  const after = load(f.ledger);
  if (after.broken) return after.broken;
  const groups = roundGroups(after.events.slice(lastAnchor(after.events) + 1), n, sha, cfg.rules);
  const keys = groups.filter((g) => g.contested).map((g) => g.key);
  lines.push(`contested: ${keys.length} of ${groups.length}${keys.length ? ` (${keys.join(', ')})` : ''}`);
  return { code: errors ? 1 : 0, out: `${lines.join('\n')}\n`, err: '' };
}
