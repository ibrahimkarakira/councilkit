# Adapters

An adapter is how councilkit asks a model for a review or a ruling. Each reviewer and the judge in `councilkit.json` names one (see [config.md](config.md)):

| Adapter | What it runs |
|---|---|
| `codex` | `codex exec` non-interactively ([codex.md](codex.md)) |
| `command` | any program you name, as an argv array |
| `replay` | recorded transcripts, for tests (no model is called) |

## `command`: use any CLI as a reviewer

Vendor-neutral means any second model you can reach through stdin and stdout, not only Codex.

A `councilkit.json` with this one reviewer (`test/docs.test.mjs` checks it against `schemas/config.schema.json`):

<!-- test -->
```json
{
  "version": 1,
  "reviewers": [
    { "id": "second", "adapter": "command", "command": ["node", "review-cli.mjs"], "timeout_s": 600 }
  ]
}
```

The contract:

- `command` is an argv array. It is started without a shell, so no argument is ever parsed by `sh` or `cmd.exe`. A string such as `"node review-cli.mjs"` is rejected when the config loads: `adapter command must be an argv array, not a shell string`.
- The prompt arrives on stdin, and stdin is closed after it. The working directory is the repository root.
- stdout must be one JSON value and is checked against the request's schema (for a plan review, an object with a `findings` array, each finding as in `schemas/finding.schema.json`). Anything else is recorded as verdict `error`.
- stdout is capped at 1 MB (1,048,576 bytes). Past that the program is killed and the reply is `output too large`.
- A program still running after `timeout_s` seconds (default 600) is killed with its child processes.
- stderr is yours for logging. councilkit never shows or stores its text; only its SHA-256 is recorded, as `stderr_sha256` on the `review.submitted` event (`councilkit review run`) or on each `judge.ruled` event (`councilkit judge`).
- A non-zero exit code is a failed review.

## Example script

This reviewer flags a plan that still says TODO. Save it as `review-cli.mjs`; a real one would send the prompt to a model and print the model's JSON. The test suite runs this exact block through the adapter (`test/command.test.mjs`).

```js
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { prompt += chunk; });
process.stdin.on('end', () => {
  const findings = /TODO/.test(prompt) ? [{
    id: 'F1',
    anchor: 'Plan',
    category: 'completeness',
    severity: 'major',
    claim: 'The plan still contains TODO.',
  }] : [];
  console.error(`review-cli: ${findings.length} finding(s)`);
  process.stdout.write(JSON.stringify({ findings }));
});
```

## Windows

Programs installed as `.cmd` or `.bat` shims (most npm global installs) cannot be started without a shell, and the `command` adapter never uses one; such a program fails with `could not start <program>: EINVAL` when named by path, or `could not start <program>: ENOENT` when named bare (Windows does not search PATH for `.cmd` without a shell). Name the interpreter and the script instead: `["node", "C:/tools/review-cli.mjs"]`, not `["review-cli"]`.
