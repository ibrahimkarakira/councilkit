# Threat model: what the ledger protects and what it does not

The ledger is tamper-evident, not tamper-proof. It makes an accidental or careless change visible.
It does not stop someone who can write to the repository from rewriting history on purpose. This page
says where that line is, so nobody reads more into a passing `verify` than it proves.

## Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| The ledger | `.councilkit/<slug>/ledger.jsonl` | the record of which plan was reviewed, by whom, what the judge ruled and which build passed |
| The plan of record | `.councilkit/<slug>/plan.md`, bound by `plan_sha` | a review only counts for the plan it read |
| The chain head | the `councilkit digest` line pasted into the PR | the only part of the record that lives outside the ledger file |
| Replay transcripts | `fixtures/transcripts/` | committed to a public repository, so they must hold no personal data |

## Who can rewrite what

- **A writer with repository access** (the PR author, any collaborator with push rights, or a
  process running as one of them) can edit, delete or add ledger lines.
  A writer with repository access can rewrite the entire ledger and recompute every hash.
  The hash function is public and there is no key, so a rewritten chain verifies just like the original.
- **A model or adapter** cannot write to the ledger directly. councilkit writes every line; what a
  model returns reaches the ledger only through the parsing described under "Adapter output is untrusted data" below.
- **A reader** (a reviewer, CI, anyone with the clone) can check the chain but changes nothing.

## What `verify` detects

`councilkit ledger verify` and `councilkit verify --ci` ([CI guide](ci.md)) detect:

1. an edited line: its hash no longer matches its content;
2. a reordered, inserted or deleted line in the middle: `seq` or `prev` no longer lines up;
3. a plan edited after its last recorded event: the last `plan_sha` no longer matches `plan.md`;
4. a truncated ledger, but only when a head is given: `--expect-head` or `--heads <file>` compares the
   last hash with the pasted digest line.

## What it cannot detect

- **A full rewrite.** Someone who rewrites the ledger and recomputes every hash produces a valid chain.
  If they also change the pasted digest line, the head check passes too.
- **Truncation without an anchor.** Delete the last lines and what is left is still a valid chain;
  plain `verify` passes.
- **A false event.** The ledger proves that a line was written, not that what it says happened. A
  `build.recorded` written by hand looks the same as one written by `councilkit build record`.
- **Who wrote a line.** `actor` is a field anyone can set. The ledger holds no signatures.

## Anchoring the chain head

The head is only as strong as the place it is kept. In order of strength:

1. **Paste `councilkit digest` into the PR body** and run `verify --ci --heads` on it. The PR keeps
   its edit history, so a changed digest line is visible to anyone reading the PR. This stops silent
   truncation, not an author who rewrites both the ledger and the pasted line.
2. **Sign your commits.** A signed commit that adds ledger lines ties them to a key. With signed
   commits required on the branch, a later rewrite needs a new signature from someone holding a key.
3. **Protect the branch.** Require a pull request, forbid force pushes and deletions on `main`. Once
   merged, a ledger can then only change through another reviewed PR.

None of these makes the ledger tamper-proof. Together they mean a rewrite needs someone with write
access acting on purpose, and leaves a trace in the PR history.

## Adapter output is untrusted data

A reviewer or judge reply can contain anything: instructions aimed at the next model, text copied from
the plan, a path or token from the machine it ran on, or adapter stderr. councilkit treats all of it as
data:

- **The ledger keeps parsed fields only.** A reply is parsed and checked against the finding schema
  (or the judge's ruling schema). The ledger stores the parsed findings, or the judge's `ruling` and
  `reason`. Those fields are still text a model wrote: read them as claims, not instructions.
- **Never stderr, raw replies or error messages.** When a reply fails (the adapter errors, the reply is
  not JSON, a finding is off the schema), the ledger records `verdict: "error"`, a fixed reason
  (`adapter failed`, `invalid reply` or `invalid lens output`) and `error_sha256`, the SHA-256 of the
  full message. The full message is printed to the person running the command and nowhere else.
  `build.recorded` likewise stores `output_sha256`, never the test output.
  `test/untrusted-output.test.mjs` checks this.
- **Prompts quote, never splice.** The plan travels inside one JSON block with backticks escaped, so
  plan text cannot close the fence and pose as prompt instructions.
- **Reviewers cannot write.** The `codex` adapter runs with `--sandbox read-only` by default and refuses
  `danger-full-access`. The lens agents have `Write` and `Edit` disallowed.
- **Transcripts are screened before commit.** `scripts/record-transcript.mjs` refuses a transcript that
  holds a home path or an e-mail address.

## Local checks for this repository

`node scripts/check.mjs` also fails if any file exists under `.github/workflows/`: this repository runs
no hosted CI. For maintainers, `node scripts/check.mjs --private-terms` adds a `forbidden-terms` step:
it reads a list of terms from a private file outside the repository (path in
`COUNCILKIT_PRIVATE_TERMS`) and fails on any file that contains one. Without that variable the flag
fails closed. Matches print the file, the line and the term's position in the list, never the
term. Contributors run plain `node scripts/check.mjs`, which skips the step and says so.

## Reporting

See [SECURITY.md](../SECURITY.md).
