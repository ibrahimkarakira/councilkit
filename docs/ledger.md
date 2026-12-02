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

## Example

A plan, two reviews that disagree on one finding, the judge's ruling and the passed review gate. `test/release.test.mjs` checks that this block is exactly `fixtures/ledger-ok.jsonl` and that it verifies.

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
```

Exit codes: 0 ok, 1 I/O error, 2 bad usage or input, 3 ledger chain broken. `append` refuses to extend a broken ledger.
