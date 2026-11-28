# Security Policy

## Supported versions

councilkit is pre-release. Only the latest commit on `main` receives fixes.

## What councilkit does and does not protect

The evidence ledger is tamper-evident, not tamper-proof. `councilkit verify` detects an edited,
reordered or (with a pasted chain head) truncated ledger, and a plan changed after its review. It
cannot stop someone with write access to your repository from rewriting the whole ledger and
recomputing every hash. [docs/threat-model.md](docs/threat-model.md) lists what is detected, what is
not, how to anchor the chain head, and how model and adapter output is handled as untrusted data.

A report that the ledger can be fully rewritten by someone with repository write access describes the
documented limit, not a vulnerability. Reports we want:

- a change to a ledger, plan or pasted head that `verify` should catch and does not;
- adapter stderr, a raw model reply or an error message quoting either, written to the ledger;
- a way for plan text or a model reply to break out of its JSON block in a prompt, or to make a
  reviewer write to the working tree;
- a committed transcript or fixture holding personal data.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately: use the repository's **Security** tab, **Report a vulnerability**, when it is available, or email the maintainer, Ibrahim Karakira, at ibrahimkarakira@hotmail.com.

Include what you found, how to reproduce it, and the impact you expect. You will get a reply as soon as practical.
