# Release checklist

Copy this list into the release PR and tick each line with its evidence. Merging the PR that adds or changes `.claude-plugin/marketplace.json` publishes the plugin, so only the maintainer merges a release PR.

## Before the PR

- [ ] `version` is the same in `.claude-plugin/plugin.json` and `package.json`, and `CHANGELOG.md` has a `## [x.y.z] - YYYY-MM-DD` section and its link (checked by `test/release.test.mjs`).
- [ ] `node scripts/check.mjs` exits 0 on Windows 11 (output and exit code in the PR).
- [ ] `node scripts/check.mjs --docker` exits 0 on Node 22 and 24 (output and exit code in the PR).
- [ ] `claude plugin validate --strict .` prints `Validation passed`.
- [ ] From the PR branch: `claude plugin marketplace add ./` then `claude plugin install councilkit@councilkit` succeed; remove both afterwards.
- [ ] Every README sentence about behaviour maps to a test name, listed in the PR.

## After the maintainer merges (rebase)

- [ ] If the day changed, update the `CHANGELOG.md` date.
- [ ] `git switch main && git pull --ff-only`, then from the repo root `claude plugin tag --push` (checks the plugin, then creates and pushes `councilkit--vx.y.z`).
- [ ] `gh release create councilkit--vx.y.z --verify-tag` with the `CHANGELOG.md` section as notes.
- [ ] From a clean directory: `claude plugin marketplace add ibrahimkarakira/councilkit` and `claude plugin install councilkit@councilkit` succeed.
