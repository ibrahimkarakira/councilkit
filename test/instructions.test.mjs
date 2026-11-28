import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderInstructions, STAGES } from '../lib/instructions.mjs';
import { main } from '../lib/cli.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const golden = join(root, 'fixtures', 'codex', 'instructions.golden.md');

// Collects what main writes to out and err.
function sink() {
  let text = '';
  return { write: (s) => { text += s; }, get text() { return text; } };
}

test('emit-instructions: codex rendering equals the golden file', () => {
  assert.equal(renderInstructions('codex'), readFileSync(golden, 'utf8'));
});

test('emit-instructions: no Claude Code placeholders survive the rendering', () => {
  const text = renderInstructions('codex');
  for (const leftover of ['$ARGUMENTS', '${CLAUDE_SKILL_DIR}', '/councilkit:', 'disable-model-invocation']) {
    assert.ok(!text.includes(leftover), `found ${leftover}`);
  }
  assert.doesNotMatch(text, /\$\d/);
  for (const stage of STAGES) assert.match(text, new RegExp(`^## councilkit ${stage}$`, 'm'));
});

test('emit-instructions: the files the stages read are inlined, no checkout path is referenced', () => {
  const text = renderInstructions('codex');
  // `skills/*/SKILL.md` in the header names the source; any other skills/, agents/ or schemas/
  // path, or a relative link, would point at a file the user's project does not have.
  assert.doesNotMatch(text, /(?:skills|agents|schemas)\/(?!\*\/SKILL\.md)/);
  assert.doesNotMatch(text, /\]\((?!https?:)/);
  const strip = (s) => s.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n\n?/, '').trimEnd();
  assert.ok(text.includes(strip(readFileSync(join(root, 'skills', 'plan', 'template.md'), 'utf8'))), 'plan template');
  for (const lens of readdirSync(join(root, 'agents')).filter((f) => f.startsWith('lens-'))) {
    assert.match(text, new RegExp(`^### ${lens.slice(0, -3)}$`, 'm'));
    const firstLine = strip(readFileSync(join(root, 'agents', lens), 'utf8')).split('\n')[0];
    assert.ok(text.includes(firstLine), lens);
  }
});

test('emit-instructions: the CLI prints the rendering for --target codex', () => {
  const out = sink();
  const err = sink();
  assert.equal(main(['emit-instructions', '--target', 'codex'], out, err), 0, err.text);
  assert.equal(out.text, readFileSync(golden, 'utf8'));
});

test('emit-instructions: an unknown or missing target is a usage error (exit 2)', () => {
  for (const args of [['--target', 'cursor'], []]) {
    const out = sink();
    const err = sink();
    assert.equal(main(['emit-instructions', ...args], out, err), 2);
    assert.match(err.text, /--target must be codex/);
    assert.equal(out.text, '');
  }
});
