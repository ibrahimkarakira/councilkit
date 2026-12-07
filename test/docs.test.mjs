// Reference docs that cannot drift (roadmap D25): every ```json block placed right after a
// `<!-- test -->` line in docs/ is validated against the schema its file documents, every ledger
// event type has a tested example line, and every relative link in the repo's Markdown resolves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVENT_TYPES, lineHash, verify } from '../lib/ledger.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r/g, '');
const SCHEMA_OF = {
  'docs/ledger.md': 'schemas/ledger-event.schema.json',
  'docs/config.md': 'schemas/config.schema.json',
  'docs/adapters.md': 'schemas/config.schema.json',
};

// [{ file, line, value }] for each tagged block; `value` is the parsed JSON (or the parse Error).
function taggedBlocks(text, file) {
  return [...text.matchAll(/^<!-- test -->\n```json\n([\s\S]*?)^```$/gm)].map((m) => {
    const line = text.slice(0, m.index).split('\n').length;
    try {
      return { file, line, value: JSON.parse(m[1]) };
    } catch (e) {
      return { file, line, value: e };
    }
  });
}

// ponytail: a JSON Schema subset, exactly the keywords our three schemas use; an unknown keyword
// throws, so a schema edit cannot slip past it. Swap for a full validator if the schemas outgrow it.
const ANNOTATIONS = ['$schema', '$id', 'title', 'description', '$defs'];
const KEYWORDS = new Set([...ANNOTATIONS, 'type', 'const', 'enum', 'required', 'properties', 'additionalProperties',
  'unevaluatedProperties', 'pattern', 'minimum', 'minItems', 'minLength', 'items', '$ref', 'allOf', 'if', 'then']);
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const deref = (top, ref) => ref.slice(2).split('/').reduce((s, k) => s[k], top);
const subschemas = (s, top) => [...(s.allOf ?? []), ...(s.$ref ? [deref(top, s.$ref)] : [])];
const evaluated = (s, top) => [...Object.keys(s.properties ?? {}), ...subschemas(s, top).flatMap((x) => evaluated(x, top))];

function schemaErrors(value, s, top = s, at = '$') {
  const unknown = Object.keys(s).find((k) => !KEYWORDS.has(k));
  if (unknown) throw new Error(`docs.test validator does not support the keyword ${unknown}`);
  const out = subschemas(s, top).flatMap((x) => schemaErrors(value, x, top, at));
  if (s.if && s.then && !schemaErrors(value, s.if, top, at).length) out.push(...schemaErrors(value, s.then, top, at));
  const t = typeOf(value);
  if (s.type && ![s.type].flat().some((w) => w === t || (w === 'number' && t === 'integer'))) return [...out, `${at} must be ${s.type}`];
  if ('const' in s && value !== s.const) out.push(`${at} must be ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.includes(value)) out.push(`${at} must be one of ${s.enum.join(', ')}`);
  if (t === 'string' && s.minLength && [...value].length < s.minLength) out.push(`${at} is too short`);
  if (t === 'string' && s.pattern && !new RegExp(s.pattern, 'u').test(value)) out.push(`${at} does not match ${s.pattern}`);
  if (t === 'integer' && s.minimum !== undefined && value < s.minimum) out.push(`${at} must be at least ${s.minimum}`);
  if (t === 'array' && s.minItems && value.length < s.minItems) out.push(`${at} needs at least ${s.minItems} items`);
  if (t === 'array' && s.items) value.forEach((v, i) => out.push(...schemaErrors(v, s.items, top, `${at}[${i}]`)));
  if (t === 'object') {
    for (const k of s.required ?? []) if (!(k in value)) out.push(`${at}.${k} is required`);
    for (const [k, sub] of Object.entries(s.properties ?? {})) if (k in value) out.push(...schemaErrors(value[k], sub, top, `${at}.${k}`));
    const known = s.additionalProperties === false ? Object.keys(s.properties ?? {}) : s.unevaluatedProperties === false ? evaluated(s, top) : null;
    if (known) for (const k of Object.keys(value)) if (!known.includes(k)) out.push(`${at}.${k} is not allowed`);
  }
  return out;
}

const blocks = Object.keys(SCHEMA_OF).flatMap((file) => taggedBlocks(read(file), file));

test('every tagged json block in docs/ is valid JSON and matches its schema', () => {
  for (const [file, schemaFile] of Object.entries(SCHEMA_OF)) {
    const schema = JSON.parse(read(schemaFile));
    const mine = blocks.filter((b) => b.file === file);
    assert.ok(mine.length > 0, `${file} has no <!-- test --> json block`);
    for (const { line, value } of mine) {
      assert.ok(!(value instanceof Error), `${file}:${line}: ${value.message}`);
      assert.deepEqual(schemaErrors(value, schema), [], `${file}:${line} against ${schemaFile}`);
    }
  }
});

test('no other docs page carries a <!-- test --> block the suite would skip', () => {
  for (const name of readdirSync(join(root, 'docs')).filter((n) => n.endsWith('.md'))) {
    const file = `docs/${name}`;
    if (!(file in SCHEMA_OF)) assert.doesNotMatch(read(file), /<!-- test -->/, `${file} is not in SCHEMA_OF`);
  }
});

test('every ledger event type has a tested example line in docs/ledger.md, and its hash is right', () => {
  const lines = blocks.filter((b) => b.file === 'docs/ledger.md').map((b) => b.value);
  for (const type of EVENT_TYPES) assert.ok(lines.some((l) => l.type === type), `docs/ledger.md has no example for ${type}`);
  for (const l of lines) assert.equal(l.hash, lineHash(l), `example ${l.type} seq ${l.seq}: hash does not match its content`);
});

test('the per-type examples in docs/ledger.md form one chain that verifies', (t) => {
  const lines = blocks.filter((b) => b.file === 'docs/ledger.md').map((b) => JSON.stringify(b.value));
  const dir = mkdtempSync(join(tmpdir(), 'councilkit-docs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'ledger.jsonl'), lines.map((l) => `${l}\n`).join(''));
  assert.deepEqual(verify(join(dir, 'ledger.jsonl')), { ok: true, line: lines.length, reason: null });
});

test('the validator rejects what the schemas forbid', () => {
  const config = JSON.parse(read('schemas/config.schema.json'));
  assert.deepEqual(schemaErrors({ version: 1 }, config), []);
  assert.deepEqual(schemaErrors({ reviewers: [{ id: 'x', adapter: 'command' }] }, config), ['$.reviewers[0].command is required']);
  assert.deepEqual(schemaErrors({ judge: { adapter: 'codex', extra: 1 } }, config), ['$.judge.extra is not allowed']);
  assert.deepEqual(schemaErrors({ rules: { max_fix_rounds: 0 } }, config), ['$.rules.max_fix_rounds must be at least 1']);
  const ledger = JSON.parse(read('schemas/ledger-event.schema.json'));
  assert.ok(schemaErrors({ v: 1, type: 'plan.made' }, ledger).includes('$.type must be one of ' + EVENT_TYPES.join(', ')));
  assert.throws(() => schemaErrors(1, { format: 'date' }), /keyword format/);
});

// Relative links in every Markdown file outside node_modules and .git: the target file must exist.
const SKIP = new Set(['node_modules', '.git', '.councilkit']);
const markdown = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return SKIP.has(e.name) ? [] : markdown(join(dir, e.name));
  return e.name.endsWith('.md') ? [join(dir, e.name)] : [];
});

test('every relative Markdown link resolves to a file in the repo', () => {
  const broken = markdown(root).flatMap((file) => {
    const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
    return [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1])
      .filter((href) => !/^([a-z]+:|#)/i.test(href))
      .filter((href) => !existsSync(resolve(dirname(file), decodeURIComponent(href.split('#')[0]))))
      .map((href) => `${file.slice(root.length + 1)}: ${href}`);
  });
  assert.deepEqual(broken, []);
});
