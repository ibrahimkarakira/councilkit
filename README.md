# councilkit

Vendor-neutral multi-model delivery pipeline for Claude Code: plan, cross-model review, judge on disagreements, diff-sized panel, hash-chained evidence ledger.

v0.1.0 is the first usable slice. Every stage runs and records itself in the ledger; the only live model adapter is `codex`, and it has been tested against a fake `codex`, not a real one.

## Install

```sh
claude plugin marketplace add ibrahimkarakira/councilkit
claude plugin install councilkit@councilkit
```

Requires Node.js 22 or later and git; there are no dependencies. While the plugin is enabled, Claude Code puts its `bin/` on the Bash tool's `PATH`, so Claude can run `councilkit` by name. From a clone, run `node bin/councilkit`.

## Quick start

Try the whole pipeline offline, no model or API key needed: `node scripts/demo.mjs` ([quickstart](docs/quickstart.md)). It runs plan, plan review, judge, build, panel, verdict and report on an invented todo CLI and ends with `verify: ok`.

In your own project the stages are the skills `/councilkit:plan`, `/councilkit:plan-review`, `/councilkit:build`, `/councilkit:panel` and `/councilkit:report`. Reviewers and the judge are set in `councilkit.json` ([config](docs/config.md)).

## What works in v0.1.0

- `councilkit plan hash <file>`: a SHA-256 of the plan that ignores CRLF, a leading BOM and trailing spaces, and changes on a one-word edit.
- `councilkit plan lint <file>`: exit 2 names each missing section.
- `councilkit gate review`: exit 2 when `plan.md` no longer matches the plan of record; `councilkit plan rebind` records an intended change.
- `councilkit review run --target plan`: asks every reviewer in `councilkit.json`; a stale plan exits 2 before any reviewer is called.
- `councilkit judge`: only contested findings reach the judge; with none contested, no model is called.
- `councilkit panel`: picks the review lenses by changed-line count.
- `councilkit build record`, `councilkit verdict` and `councilkit report`: `verdict` says `approve` only with a passing build for `HEAD` and no blocker left standing.
- The ledger ([format](docs/ledger.md)): `councilkit ledger verify` exits 3 naming the first bad line after an edit, a deleted middle line or a reorder. Lines removed from the end pass plain `verify`; `councilkit digest` in the PR plus `councilkit verify --ci --heads` catches that ([CI guide](docs/ci.md), [threat model](docs/threat-model.md)).

## What does not work yet

- The `codex` adapter has not been run against a real Codex; running the stages inside Codex is `[UNCLEAR]` ([Codex as host](docs/codex-host.md)).
- Unreleased: the `command` adapter runs any CLI that reads the prompt on stdin and prints JSON ([adapters](docs/adapters.md)); it has been tested with fake CLIs, not with a real model CLI.
- Tested on Windows 11 and on Linux (`node:22` and `node:24` in Docker), which compute the same plan hashes; macOS is `[UNCLEAR]` until a user confirms ([platform notes](docs/windows.md)).

## Develop

`node scripts/check.mjs` runs the full local suite; `node scripts/check.mjs --docker` reruns it on Node 22 and 24 in Linux containers. There is no hosted CI.

Licence: Apache-2.0.
