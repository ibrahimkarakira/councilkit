# Config: `councilkit.json`

Status: the loader and validator exist (`lib/config.mjs`, `loadConfig(dir)`). `councilkit judge` reads `judge` and `rules.blocker_severities`, `councilkit review run` reads `reviewers` and `rules.blocker_severities`, `councilkit review run` and `councilkit gate merge` read `rules.max_fix_rounds`, and `councilkit panel` reads `panel.tiers`; `dir` and `rules.block_on_stale_plan` are not used by any command yet, and the CLI still writes to `.councilkit/` whatever `dir` says. Where a meaning below says "will", it describes planned behaviour.

One file at the repo root will drive the reviewers, the judge, the review panel tiers and the rules. It is optional: without it `loadConfig` returns the defaults below. `schemas/config.schema.json` describes the file as written, partial files included, for editors; `lib/config.mjs` is authoritative and also checks what the schema cannot (unique reviewer ids, ascending tiers).

## Example

The test suite loads this exact block (`test/config.test.mjs`) and checks it against `schemas/config.schema.json` (`test/docs.test.mjs`), so it cannot drift from the code or the schema.

<!-- test -->
```json
{
  "version": 1,
  "dir": ".councilkit",
  "reviewers": [
    { "id": "codex", "adapter": "codex", "model": null, "sandbox": "read-only", "timeout_s": 600 },
    { "id": "second", "adapter": "command", "command": ["my-review-cli", "--json"], "timeout_s": 600 }
  ],
  "judge": { "adapter": "codex", "model": null, "timeout_s": 600 },
  "panel": {
    "tiers": [
      { "max_changed_lines": 50,  "lenses": ["correctness", "acceptance"] },
      { "max_changed_lines": 400, "lenses": ["correctness", "acceptance", "tests"] },
      { "max_changed_lines": null, "lenses": ["correctness", "acceptance", "tests", "security", "performance"] }
    ]
  },
  "rules": { "max_fix_rounds": 3, "blocker_severities": ["blocker"], "block_on_stale_plan": true }
}
```

`my-review-cli` is a placeholder for any command that reads a prompt on stdin and prints JSON.

## Keys

| Key | Meaning | Default |
|---|---|---|
| `version` | Config format version. Must be `1`. | `1` |
| `dir` | Where ledgers and plans will live. | `.councilkit` |
| `reviewers` | Non-empty list. Each has a unique `id` and an `adapter` (`codex`, `command` or `replay`); optional `model` (`null` = the adapter's default), `sandbox`, `timeout_s` (integer seconds, at least 1). `command` adapters need `command`, an argv array; a string is rejected (`adapter command must be an argv array, not a shell string`). See [adapters](adapters.md). `councilkit review run --target plan` calls every reviewer in parallel and records each as `review.submitted` with `data.reviewer` = `id`. | one `codex` reviewer, read-only, 600 s |
| `judge` | One adapter, same fields as a reviewer without `id`. `councilkit judge` calls it only on contested findings and records its `adapter` and `model` as the actor. | `codex`, 600 s |
| `panel.tiers` | Sizes the panel by diff size: `councilkit panel --base <ref> [--json]` counts added plus deleted lines from `git diff --numstat` since the merge base of `<ref>` and `HEAD`, working tree and untracked files included, ignored files left out (binary files count as 0 and are listed), and picks the first tier whose `max_changed_lines` is not exceeded. `max_changed_lines` must strictly increase from tier to tier; `null` means "no upper bound" and is allowed only on the last tier. `lenses` is a non-empty list. | the three tiers above |
| `rules.max_fix_rounds` | Integer, at least 1. The number of review rounds a plan gets. A round is opened by `councilkit review run` (`round.opened`) or recorded by a review in it, and the count starts again at 1 after `plan rebind`. When round `max_fix_rounds` or a later one still has a blocker the judge did not dismiss, `councilkit review run` and `councilkit gate merge` exit 2 without calling a reviewer, append `gate.blocked` with `reason: "max_fix_rounds"`, `round`, `max_fix_rounds` and `blockers`, and print the escalation: revise the plan and `plan rebind`, or stop. | `3` |
| `rules.blocker_severities` | Severities that count as blocking. `councilkit judge` treats a finding as contested when reviewers put it on opposite sides of this list; blocking the gate on them is planned. | `["blocker"]` |
| `rules.block_on_stale_plan` | Will block when the plan changed after review. | `true` |

No model names are baked in. A file may set only some keys: missing top-level keys take the defaults, and `judge`, `panel` and `rules` merge one level deep over theirs (so `{"rules":{"max_fix_rounds":5}}` keeps the other two rules).

## Errors

Unknown keys and bad values are rejected, and every problem is reported with its path, for example:

```
/path/to/repo/councilkit.json: panel.tiers[1].max_changed_lines must be greater than the previous tier
```
