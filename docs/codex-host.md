# Codex as host

Can the councilkit stages run inside [Codex](https://github.com/openai/codex) instead of Claude Code? This page lists what is known, split by how it is known. Docs checked on 2026-11-29.

## Verified (from Codex docs and source)

| Claim | Source |
|---|---|
| Codex runs non-interactively as `codex exec`, which the `codex` adapter uses to call Codex as a reviewer or judge ([adapter page](codex.md)). | https://learn.chatgpt.com/docs/non-interactive-mode |
| `codex exec` requires a Git repository unless `--skip-git-repo-check` is passed. The adapter does not pass it, so it runs only inside a Git repository. | https://learn.chatgpt.com/docs/non-interactive-mode |
| Codex reads `AGENTS.md` before doing any work: `~/.codex/AGENTS.override.md` or `~/.codex/AGENTS.md` (first non-empty), then one file per directory from the project root (by default the Git root) down to the working directory, concatenated, up to `project_doc_max_bytes` (32 KiB by default). The project files are skipped entirely when the project's trust level is `untrusted` or `project_doc_max_bytes` is 0 (`load_project_instructions` returns nothing; a project with no trust level set still loads them). | https://learn.chatgpt.com/docs/agent-configuration/agents-md; `codex-rs/core/src/agents_md.rs` and `codex-rs/codex-home/src/instructions/mod.rs` in https://github.com/openai/codex |
| Codex loads skills: a directory with a `SKILL.md` whose frontmatter has `name` and `description`. Repository skills live in `.agents/skills` in each directory from the working directory up to the repository root; user skills in `$HOME/.agents/skills`. | https://learn.chatgpt.com/docs/build-skills; `codex-rs/ext/skills/src/loader/mod.rs` and `codex-rs/ext/skills/src/host_roots.rs` in https://github.com/openai/codex |
| Codex can invoke a skill explicitly (`$` mention or `/skills`) or implicitly when the task matches its `description`. | https://learn.chatgpt.com/docs/build-skills |
| Codex plugins bundle skills, MCP servers and hooks. | https://learn.chatgpt.com/docs/skills-and-plugins |

## Tested (run in this repo)

- `councilkit emit-instructions --target codex` prints the five stages (plan, plan-review, build, panel, report) as one plain Markdown file for `AGENTS.md`, rendered from `skills/*/SKILL.md`: the Claude Code argument placeholders (`$ARGUMENTS`, `$0`, `$1`, `$2`) become named placeholders such as `<slug>`, `${CLAUDE_SKILL_DIR}` and relative links point at files inlined into the rendering (the plan template; the `agents/lens-*.md` reviewer instructions get their own section), and `/councilkit:<stage>` references become stage names. Test: `test/instructions.test.mjs` ("codex rendering equals the golden file" against `fixtures/codex/instructions.golden.md`, "no Claude Code placeholders survive the rendering", "the files the stages read are inlined, no checkout path is referenced", and the CLI and usage-error tests).
- The `codex` adapter, against a fake `codex` that replays synthetic transcripts. Test: `test/codex.test.mjs`. No real `codex` has been run ([adapter page](codex.md)).

Use it from the root of a project that has councilkit on `PATH`:

```
councilkit emit-instructions --target codex >> AGENTS.md
```

The rendering is self-contained: the plan template and the lens reviewer instructions are inlined, so it needs no councilkit checkout next to `AGENTS.md`. A test checks that it references no `skills/`, `agents/` or `schemas/` path. Codex ignores the project's `AGENTS.md` if the project is marked untrusted, and the rendering (about 17 KB) must fit in `project_doc_max_bytes` together with any other `AGENTS.md` text.

## Unverified

- `[UNCLEAR]` Whether a Codex session following the rendered `AGENTS.md` runs a stage end to end. Codex is not installed on the machine that wrote this page, so nothing here has run inside Codex.
- `[UNCLEAR]` Whether Codex can run the panel stage's lens reviewers in parallel and without file writes, as step 4 of the panel stage asks. In Claude Code these are the plugin's `agents/lens-*.md` subagents.
- `[UNCLEAR]` Whether the `skills/*/SKILL.md` files work as Codex skills if copied into `.agents/skills`. Their frontmatter has the `name` and `description` Codex needs, but the bodies use Claude Code argument substitution (`$ARGUMENTS`, `$0`) and `${CLAUDE_SKILL_DIR}`, which the Codex docs checked here do not describe. This is why the rendering exists.
- `[UNCLEAR]` Packaging councilkit as a Codex plugin. Not tried.
- `[UNCLEAR]` The hook in `hooks/` (stale-plan warning) under Codex. Codex plugins can carry hooks, but the hook format was not compared.
