// Generic command adapter (roadmap D21): any CLI as a reviewer or judge. cfg.command is an argv array
// started without a shell, so no argument is ever parsed by sh or cmd.exe. The prompt goes on stdin;
// stdout must be one JSON value, at most MAX_OUTPUT bytes, and is checked against request.schema.
// stderr is never returned or recorded as text: only its SHA-256 (stderr_sha256) travels with the reply.
// Windows .cmd and .bat shims need a shell, so they are not started; use ["node", "script.js"]. See docs/adapters.md.
import { createHash } from 'node:crypto';
import { exec } from './spawn.mjs';

export const MAX_OUTPUT = 1024 * 1024;
const DEFAULT_TIMEOUT_S = 600;

const sha = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;
const fail = (error, exit = null, extra = {}) => ({ ok: false, json: null, raw: '', exit, error, ...extra });
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

// { stderr_sha256 } from an adapter reply when it carries a well-formed hash, else {}. The ledger
// writers (review run, judge) spread this into event data, so stderr text can never reach the ledger.
export const keptStderr = (reply) =>
  /^sha256:[0-9a-f]{64}$/.test(reply?.stderr_sha256 ?? '') ? { stderr_sha256: reply.stderr_sha256 } : {};

// First mismatch against the JSON Schema subset councilkit's own request schemas use
// (type, required, properties, items, enum), or null when the value fits.
// ponytail: not a full JSON Schema validator; add keywords here when a request schema needs them.
export function schemaError(value, schema, path = '') {
  if (!schema) return null;
  const at = path || 'reply';
  const t = typeOf(value);
  if (schema.type && schema.type !== t && !(schema.type === 'number' && t === 'integer')) return `${at} must be ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${at} must be one of ${schema.enum.join(', ')}`;
  if (t === 'object') {
    const missing = (schema.required ?? []).find((k) => !(k in value));
    if (missing) return `${path ? `${path}.` : ''}${missing} is required`;
    for (const [k, sub] of Object.entries(schema.properties ?? {})) {
      const e = k in value ? schemaError(value[k], sub, path ? `${path}.${k}` : k) : null;
      if (e) return e;
    }
  }
  if (t === 'array' && schema.items) {
    for (const [i, item] of value.entries()) {
      const e = schemaError(item, schema.items, `${path}[${i}]`);
      if (e) return e;
    }
  }
  return null;
}

export function createCommandAdapter(cfg = {}) {
  return {
    name: 'command',
    async run(request) {
      const argv = cfg.command;
      if (!Array.isArray(argv) || argv.length === 0) return fail('adapter command must be an argv array, not a shell string');
      const timeoutS = request.timeout_s ?? cfg.timeout_s ?? DEFAULT_TIMEOUT_S;
      const r = await exec(argv[0], argv.slice(1), { cwd: request.cwd ?? process.cwd(), input: request.prompt ?? '', timeoutMs: timeoutS * 1000, maxOutput: MAX_OUTPUT });
      if (r.error) return fail(`could not start ${argv[0]}: ${r.error.code ?? r.error.message}`);
      const kept = { stderr_sha256: sha(r.stderr) };
      if (r.stopped === 'too large') return fail(`output too large (over ${MAX_OUTPUT} bytes)`, r.status, kept);
      if (r.stopped === 'timeout') return fail(`${argv[0]} timed out after ${timeoutS} s`, r.status, kept);
      if (r.status !== 0) return fail(`${argv[0]} exited with code ${r.status}`, r.status, kept);
      let json;
      try {
        json = JSON.parse(r.stdout);
      } catch {
        return fail('command reply is not JSON', r.status, kept);
      }
      const bad = schemaError(json, request.schema);
      if (bad) return fail(`command reply does not match the schema: ${bad}`, r.status, kept);
      return { ok: true, json, raw: r.stdout, exit: r.status, ...kept };
    },
  };
}
