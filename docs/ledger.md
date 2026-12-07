# Evidence ledger: `.councilkit/<slug>/ledger.jsonl`

Every councilkit step for one task appends one line to an append-only JSON Lines file. Each line carries the hash of the line before it, so editing a line, deleting a line before the last one or reordering lines breaks the chain, and `councilkit ledger verify --slug <slug>` names the first bad line (exit 3).

Removing lines from the end is not detected by plain `verify`: the ledger does not record its own length or last hash. Paste `councilkit digest --slug <slug>` into the PR and check it with `councilkit verify --ci --heads <file>` or `councilkit verify --slug <slug> --expect-head <hash>` to catch truncation ([CI guide](ci.md)). A writer with repository access can still rewrite the whole chain; see the [threat model](threat-model.md).

## Line format

| Field | Meaning |
|---|---|
| `v` | Format version, always `1`. |
| `seq` | Line number, starting at 1, no gaps. |
| `ts` | UTC time, `YYYY-MM-DDTHH:MM:SSZ`. |
| `type` | One of `plan.created`, `plan.rebound`, `review.submitted`, `judge.ruled`, `gate.passed`, `gate.blocked`, `build.recorded`, `verdict.issued`, `round.opened`. |
| `plan_sha` | `sha256:<64 hex>` of the normalised plan the event is bound to (`councilkit plan hash <file>`). |
| `actor` | Who wrote the event: `role`, `adapter`, `model` (`null` when not known). |
| `data` | Event-specific object. |
| `prev` | The previous line's `hash`; `sha256:` and 64 zeros on line 1. |
| `hash` | `sha256:` plus the SHA-256 of the canonical JSON of the line without `hash`. |

`schemas/ledger-event.schema.json` is the JSON Schema for one line; `lib/ledger.mjs` is authoritative.

## Canonical JSON

councilkit's own rule (not RFC 8785): UTF-8, object keys sorted recursively by UTF-16 code units, no whitespace, and numbers must be safe integers. Floats, `NaN`, `undefined`, sparse arrays and non-plain objects (a `Date`, a `Map`) are refused before anything is written.

## Contests

A finding's contest key is `anchor|category` (which is why neither may contain `|`). Within one round, findings from different reviewers with the same key form a group. A group is contested when reviewers put it on opposite sides of `rules.blocker_severities` (one calls it a blocker, another does not), when a reviewer disputes another reviewer's finding in it (`disputes` on a finding in `schemas/finding.schema.json`, or `disputes` on the whole review), or when the builder rebuts it (`rebuttals` on a review, usually one with no findings). Review-level `disputes` and `rebuttals` are `review.submitted` data fields (see the table below). Only contested groups go to the judge; a `judge.ruled` with `dismiss` resolves a blocker, `uphold` keeps it, and `needs-human` blocks `gate review` until `plan rebind`.

## Event types

Every line has the fields above; this table is what goes in `data` and who writes it. Optional fields are in brackets.

| `type` | Written by | `data` |
|---|---|---|
| `plan.created` | the `plan` skill, through `councilkit ledger append` | `path` of the plan file. |
| `plan.rebound` | `councilkit plan rebind` (actor role `human`) | `reason` (at least 10 characters), `previous_plan_sha` (`null` when there was no plan of record). |
| `round.opened` | `councilkit review run` | `round`, `target` (`plan`). |
| `review.submitted` | `councilkit review run`; `councilkit review ingest` for a lens | [`reviewer`] (config `id`, or `lens-<name>`; both commands write it, and readers fall back to `actor.adapter` without it), [`target`], [`lens`], `round`, `verdict` (`approve`, `changes` or `error`), `findings` (each as in `schemas/finding.schema.json`, `[]` on error), [`error`, `error_sha256`] when the verdict is `error`, [`stderr_sha256`] from a `command` adapter, [`disputes`] and [`rebuttals`] (each a list of contest keys, `reviewer/id` or bare ids; no command writes them, so they come in through `councilkit ledger append`). |
| `judge.ruled` | `councilkit judge` | `round`, `contested` (contest keys; `[]` when nothing was contested), `ruling` (`uphold`, `dismiss`, `needs-human`, or `none` with an empty `contested`), `reason`, [`stderr_sha256`]. |
| `gate.passed` | `councilkit ledger append` (no command writes it) | `gate`, [`plan_sha`]: a `gate.passed` whose `plan_sha` or `data.plan_sha` differs from the plan of record blocks `gate review`. |
| `gate.blocked` | `councilkit gate review`, `councilkit gate merge`, `councilkit review run` | `gate` (`review` or `merge`), `expected`, `got`, `reason`, and `head` for `merge`. When the fix-round cap is hit, `reason` is `max_fix_rounds` with `round`, `max_fix_rounds` and `blockers` (contest keys). |
| `build.recorded` | `councilkit build record` | `base_sha`, `head_sha`, `diff_lines`, `test_cmd`, `exit` (`null` when killed by a signal), `timed_out`, `duration_ms`, `output_sha256` (the output itself is not kept). |
| `verdict.issued` | `councilkit verdict` | `verdict` (`approve` or `changes`), `round` (`null` with no review), `head`, `reasons` (`[]` on approve). |

One example line per type follows. Together they form one valid chain: a plan, a round, a review, a ruling, a passed gate, a build and a verdict, then an edit to the plan, the blocked gate it causes and the rebind. `test/docs.test.mjs` checks every block marked `<!-- test -->` against `schemas/ledger-event.schema.json`, recomputes each `hash`, and fails if a type in `lib/ledger.mjs` has no example here.

### plan.created
<!-- test -->
```json
{"v":1,"seq":1,"ts":"2026-01-01T10:00:00Z","type":"plan.created","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"cli","adapter":"councilkit","model":null},"data":{"path":".councilkit/add-json/plan.md"},"prev":"sha256:0000000000000000000000000000000000000000000000000000000000000000","hash":"sha256:3831e6132b6b6dea77a2f48b91f71e76caec44ea573ba88f4a58d153d3a17243"}
```

### round.opened
<!-- test -->
```json
{"v":1,"seq":2,"ts":"2026-01-01T10:01:00Z","type":"round.opened","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"cli","adapter":"councilkit","model":null},"data":{"round":1,"target":"plan"},"prev":"sha256:3831e6132b6b6dea77a2f48b91f71e76caec44ea573ba88f4a58d153d3a17243","hash":"sha256:e4b8d5195c51933ac1a055b64e3686f71d38e71d1f5eb8d6ee99f0d69aeb3095"}
```

### review.submitted
<!-- test -->
```json
{"v":1,"seq":3,"ts":"2026-01-01T10:02:00Z","type":"review.submitted","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"reviewer","adapter":"codex","model":null},"data":{"reviewer":"codex","target":"plan","round":1,"verdict":"changes","findings":[{"id":"F1","anchor":"Acceptance","category":"testability","severity":"blocker","claim":"No check for empty list output."}]},"prev":"sha256:e4b8d5195c51933ac1a055b64e3686f71d38e71d1f5eb8d6ee99f0d69aeb3095","hash":"sha256:95b393b6ac4642596d1e7a58817f9d730f9ddf8b9ec0521abb647dd5e8ba737b"}
```

### judge.ruled
<!-- test -->
```json
{"v":1,"seq":4,"ts":"2026-01-01T10:03:00Z","type":"judge.ruled","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"judge","adapter":"codex","model":null},"data":{"round":1,"contested":["Acceptance|testability"],"ruling":"uphold","reason":"Empty output is observable and untested."},"prev":"sha256:95b393b6ac4642596d1e7a58817f9d730f9ddf8b9ec0521abb647dd5e8ba737b","hash":"sha256:857a2c84ded8d28ac3a9c761210f1def6b038b39b3ec2654a2a3799ac3d66660"}
```

### gate.passed
<!-- test -->
```json
{"v":1,"seq":5,"ts":"2026-01-01T10:04:00Z","type":"gate.passed","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"gate","adapter":"councilkit","model":null},"data":{"gate":"review","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7"},"prev":"sha256:857a2c84ded8d28ac3a9c761210f1def6b038b39b3ec2654a2a3799ac3d66660","hash":"sha256:09559cd2cb428b83252826e96a584beb099bb8c57e79b837f2ac5759116a20f5"}
```

### build.recorded
<!-- test -->
```json
{"v":1,"seq":6,"ts":"2026-01-01T10:05:00Z","type":"build.recorded","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"build","adapter":"councilkit","model":null},"data":{"base_sha":"9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c","head_sha":"3f2a9c1d8e7b6a5f4c3d2e1f0a9b8c7d6e5f4a3b","diff_lines":42,"test_cmd":"npm test","exit":0,"timed_out":false,"duration_ms":5210,"output_sha256":"sha256:abababababababababababababababababababababababababababababababab"},"prev":"sha256:09559cd2cb428b83252826e96a584beb099bb8c57e79b837f2ac5759116a20f5","hash":"sha256:51fb09aa93bc52ee24d8bf3c98f21f40f85542f7956f3c723f582b3df0b67231"}
```

### verdict.issued
<!-- test -->
```json
{"v":1,"seq":7,"ts":"2026-01-01T10:06:00Z","type":"verdict.issued","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"verdict","adapter":"councilkit","model":null},"data":{"verdict":"changes","round":1,"head":"3f2a9c1d8e7b6a5f4c3d2e1f0a9b8c7d6e5f4a3b","reasons":["unresolved blocker Acceptance|testability (codex)"]},"prev":"sha256:51fb09aa93bc52ee24d8bf3c98f21f40f85542f7956f3c723f582b3df0b67231","hash":"sha256:ca9696ff2ae693061b40d4d5c461256ca34db937dc62810e8cbe6b69da204bd5"}
```

### gate.blocked
<!-- test -->
```json
{"v":1,"seq":8,"ts":"2026-01-01T10:07:00Z","type":"gate.blocked","plan_sha":"sha256:ba979e04abcced7439c92b1a3eed2b7fa379f8bbd54cd2f0844a6b70a357c043","actor":{"role":"gate","adapter":"councilkit","model":null},"data":{"gate":"review","expected":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","got":"sha256:ba979e04abcced7439c92b1a3eed2b7fa379f8bbd54cd2f0844a6b70a357c043","reason":"plan changed since last review: expected sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7 got sha256:ba979e04abcced7439c92b1a3eed2b7fa379f8bbd54cd2f0844a6b70a357c043"},"prev":"sha256:ca9696ff2ae693061b40d4d5c461256ca34db937dc62810e8cbe6b69da204bd5","hash":"sha256:6714d5025a83712fc0ceae1da3b98243c2b786318522886dffdd10ab81e82115"}
```

### plan.rebound
<!-- test -->
```json
{"v":1,"seq":9,"ts":"2026-01-01T10:08:00Z","type":"plan.rebound","plan_sha":"sha256:ba979e04abcced7439c92b1a3eed2b7fa379f8bbd54cd2f0844a6b70a357c043","actor":{"role":"human","adapter":"councilkit","model":null},"data":{"reason":"Added the empty-list acceptance check.","previous_plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7"},"prev":"sha256:6714d5025a83712fc0ceae1da3b98243c2b786318522886dffdd10ab81e82115","hash":"sha256:240eab220b637cdc8b209698d2a8c5b5bb344f9cb5c9f32d5b39ad63d15139df"}
```

## Example

A plan, two reviews that disagree on one finding, the judge's ruling and the passed review gate. This is the frozen release fixture: `test/release.test.mjs` checks that this block is exactly `fixtures/ledger-ok.jsonl` and that its chain verifies. It is older than the per-type chain above and shows only that the chain verifies, not the current `data` shapes: its reviews have no `reviewer` (readers use `actor.adapter`), and its `judge.ruled` has no `round`, so that ruling would apply to no round in `gate` or `verdict`. Use the per-type examples above and the event-type table for the shape `councilkit` writes today.

```jsonl
{"v":1,"seq":1,"ts":"2026-01-01T10:00:00Z","type":"plan.created","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"author","adapter":"claude-code","model":null},"data":{"path":".councilkit/add-json/plan.md"},"prev":"sha256:0000000000000000000000000000000000000000000000000000000000000000","hash":"sha256:5e080e2066baa40d9c1b7ef49e68b7ea67773bbc65e9732fe4c6889f6cc79fc8"}
{"v":1,"seq":2,"ts":"2026-01-01T10:01:00Z","type":"review.submitted","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"reviewer","adapter":"codex","model":null},"data":{"round":1,"verdict":"changes","findings":[{"id":"F1","anchor":"Acceptance","category":"testability","severity":"blocker","claim":"No check for empty list output."}]},"prev":"sha256:5e080e2066baa40d9c1b7ef49e68b7ea67773bbc65e9732fe4c6889f6cc79fc8","hash":"sha256:f5b9b95bf7962e2e4c041c4b95289e6c6ed93b94a9aaca9b22d33d3b06b99353"}
{"v":1,"seq":3,"ts":"2026-01-01T10:02:00Z","type":"review.submitted","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"reviewer","adapter":"claude-code","model":null},"data":{"round":1,"verdict":"approve","findings":[{"id":"F1","anchor":"Acceptance","category":"testability","severity":"minor","claim":"Empty list case is implied."}]},"prev":"sha256:f5b9b95bf7962e2e4c041c4b95289e6c6ed93b94a9aaca9b22d33d3b06b99353","hash":"sha256:90bf62156595b3c326e144dee4e56d0ae355d4d46a8cf3250ecbaef98b66666d"}
{"v":1,"seq":4,"ts":"2026-01-01T10:03:00Z","type":"judge.ruled","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"judge","adapter":"codex","model":null},"data":{"contested":["Acceptance|testability"],"ruling":"uphold","reason":"Empty output is observable and untested."},"prev":"sha256:90bf62156595b3c326e144dee4e56d0ae355d4d46a8cf3250ecbaef98b66666d","hash":"sha256:3006296251754c96afcf6e66ceb6403150a6ea6679972bb9a3aa427defc5dc90"}
{"v":1,"seq":5,"ts":"2026-01-01T10:04:00Z","type":"gate.passed","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7","actor":{"role":"gate","adapter":"councilkit","model":null},"data":{"gate":"review","plan_sha":"sha256:1e885578be710941ce0d2a31dbff5406209081435660ae0aaadfebbf8ce3cee7"},"prev":"sha256:3006296251754c96afcf6e66ceb6403150a6ea6679972bb9a3aa427defc5dc90","hash":"sha256:83c107d8bd7952fdb89f6cde470b69e134abae726f58f37bf6a526b495e687a6"}
```

## Commands

```sh
councilkit ledger append --slug <s> --type <t> --data '<json>' [--plan <file>] [--actor '<json>']
councilkit ledger show --slug <s>
councilkit ledger verify --slug <s>
councilkit ledger repair --slug <s> --truncate-last
```

Exit codes: 0 ok, 1 I/O error or the ledger is locked by another writer, 2 bad usage or input, 3 ledger chain broken. `append` refuses to extend a broken ledger.

## When things go wrong

- **A writer crashed mid-append.** The file ends without a newline and `verify` reports `truncated final line` with its line number. `councilkit ledger repair --slug <s> --truncate-last` removes that line, and only that line, and prints what it removed. It adds nothing to the ledger. If the first damage is anywhere else, `repair` refuses with exit 3 and leaves the file as it is.
- **Two writers at once.** Every append holds `ledger.lock` next to the ledger, created with the exclusive `wx` flag and removed afterwards, also when the append throws. A second writer gets a lock error (exit 1) and writes nothing. If no writer is running and the lock is still there, a crashed writer left it behind: delete it by hand. The exclusive flag might not work on network file systems ([Node.js fs flags](https://nodejs.org/api/fs.html#file-system-flags)), so keep one writer per ledger on a network drive.
- **A reviewer times out or returns junk.** It is recorded as `review.submitted` with `verdict: "error"`, no findings and a fixed `error` reason, so the failure is evidence rather than a gap.
- **The judge cannot decide.** A `needs-human` ruling is recorded and `gate review` exits 2 with the judge's reason.
- **The diff is empty.** `councilkit panel` reports 0 changed lines, selects tier 1 and warns on stderr that there is nothing to review.
