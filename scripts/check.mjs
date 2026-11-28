#!/usr/bin/env node
// Local check suite (no hosted CI in this repo). Runs in order, stops on the first failure:
//   1. lint: `node --check` on every .mjs file
//   2. no-workflows: fails if any file exists under .github/workflows/ (this repo runs no Actions)
//   3. forbidden-terms: only with `--private-terms`; fails closed unless $COUNCILKIT_PRIVATE_TERMS names
//      a readable file outside the repo, then fails on any file containing one of its terms (one per
//      line, # comments). Matches print file, line and the term's position in the list, never the term.
//      Without the flag it prints `forbidden-terms: skipped (no --private-terms)`.
//   4. tests: `node --test`
//   5. plugin: `claude plugin validate --strict .`
// `--docker` instead reruns `node --test` in node:22 and node:24 Linux containers, then
// test/e2e.test.mjs with `--network none`, so "offline" is enforced rather than assumed.
// `--hashes` prints the platform and the plan hash of each HASH_FIXTURES file; the local run and
// each Docker image print it, so the per-OS hashes can be compared line by line.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planSha } from '../lib/plan-hash.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', '.councilkit']);
const DOCKER_IMAGES = ['node:22', 'node:24'];
export const TERMS_ENV = 'COUNCILKIT_PRIVATE_TERMS';
export const HASH_FIXTURES = ['fixtures/plan-ok.md', 'fixtures/plan-crlf.md', 'fixtures/plan-unicode.md', 'fixtures/plan-unicode-crlf.md'];

function hashes(root) {
  console.log(`hashes: ${process.platform} node ${process.version}`);
  for (const rel of HASH_FIXTURES) console.log(`${planSha(readFileSync(join(root, rel), 'utf8'))} ${rel}`);
  return true;
}

function listFiles(dir, keep = () => true) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : listFiles(path, keep);
    return keep(entry.name) ? [path] : [];
  });
}

export const listMjs = (dir) => listFiles(dir, (name) => name.endsWith('.mjs'));
const rel = (root, file) => relative(root, file).replaceAll('\\', '/');

export function workflowFiles(root) {
  const dir = join(root, '.github', 'workflows');
  return existsSync(dir) ? listFiles(dir).map((f) => rel(root, f)) : [];
}

export const readTerms = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

// [{ file, line, term }]: `term` is the 1-based index into `terms`, so output never repeats a term.
// ponytail: reads every file whole, fine at this repo's size.
export function findTerms(root, terms) {
  const lower = terms.map((x) => x.toLowerCase());
  return listFiles(root).flatMap((file) => readFileSync(file, 'utf8').toLowerCase().split('\n').flatMap((text, i) => {
    const j = lower.findIndex((x) => text.includes(x));
    return j < 0 ? [] : [{ file: rel(root, file), line: i + 1, term: j + 1 }];
  }));
}

export function privateTerms(root, env, log = console.error) {
  const path = env[TERMS_ENV];
  if (!path) {
    log(`forbidden-terms: ${TERMS_ENV} is not set; point it at the private terms file (outside the repo)`);
    return false;
  }
  const inside = relative(root, resolve(path));
  if (!inside.startsWith('..') && !isAbsolute(inside)) {
    log(`forbidden-terms: ${TERMS_ENV} points inside the repository; keep the terms file outside it`);
    return false;
  }
  let terms;
  try {
    terms = readTerms(readFileSync(path, 'utf8'));
  } catch (e) {
    log(`forbidden-terms: cannot read ${TERMS_ENV} file: ${e.code ?? e.message}`);
    return false;
  }
  if (!terms.length) {
    log(`forbidden-terms: the ${TERMS_ENV} file holds no terms`);
    return false;
  }
  const hits = findTerms(root, terms);
  for (const h of hits) log(`forbidden-terms: ${h.file}:${h.line} matches term ${h.term}`);
  return hits.length === 0;
}

// Returns the files that failed the syntax check (empty array = all good).
export function lint(files, onError = (stderr) => process.stderr.write(stderr)) {
  return files.filter((file) => {
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (r.status !== 0) onError(r.stderr);
    return r.status !== 0;
  });
}

function run(label, command, args, opts = {}) {
  console.log(`\n== ${label}: ${[command, ...args].join(' ')}`);
  const r = spawnSync(command, args, { stdio: 'inherit', ...opts });
  if (r.error) console.error(`${label}: could not start ${command}: ${r.error.message}`);
  return r.status === 0;
}

function local(root, withTerms) {
  const files = listMjs(root);
  console.log(`== lint: node --check on ${files.length} .mjs file(s)`);
  const failed = lint(files);
  if (failed.length) {
    console.error(`lint failed: ${failed.join(', ')}`);
    return false;
  }
  console.log('\n== no-workflows');
  const workflows = workflowFiles(root);
  if (workflows.length) {
    console.error(`no-workflows: this repository runs no GitHub Actions; remove ${workflows.join(', ')}`);
    return false;
  }
  console.log('\n== forbidden-terms');
  if (!withTerms) console.log('forbidden-terms: skipped (no --private-terms)');
  else if (!privateTerms(root, process.env)) return false;
  else console.log('forbidden-terms: no matches');
  if (!run('test', process.execPath, ['--test'], { cwd: root })) return false;
  console.log('\n== hashes');
  hashes(root);
  // Windows installs may expose `claude` as a .cmd shim, which needs a shell; the command is a constant.
  return run('plugin', 'claude plugin validate --strict .', [], { cwd: root, shell: true });
}

// The docker argv lists `--docker` runs, in order.
export function dockerRuns(root) {
  const base = (image, ...extra) => ['run', '--rm', ...extra, '-v', `${root}:/app`, '-w', '/app', image, 'node'];
  return [
    ...DOCKER_IMAGES.flatMap((image) => [[...base(image), '--test'], [...base(image), 'scripts/check.mjs', '--hashes']]),
    [...base(DOCKER_IMAGES[0], '--network', 'none'), '--test', 'test/e2e.test.mjs'],
  ];
}

function docker(root) {
  return dockerRuns(root).every((args) => run('docker', 'docker', args));
}

function main(argv) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  if (argv.includes('--hashes')) return hashes(root) ? 0 : 1;
  const ok = argv.includes('--docker') ? docker(root) : local(root, argv.includes('--private-terms'));
  console.log(ok ? '\ncheck: all steps passed' : '\ncheck: FAILED');
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
