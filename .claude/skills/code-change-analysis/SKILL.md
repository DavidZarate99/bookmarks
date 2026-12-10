---
name: code-change-analysis
description: Analyzes branch commits plus staged and unstaged git changes against CLAUDE.md, contracts and specs, and reports affected components, risks with severity, and recommended tests. Use before a review, commit or PR, or when asked what a change impacts.
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git merge-base:*), Bash(git rev-parse:*)
---
Read-only analysis. Never edit, create or delete files. Never run commands
that change the repository, index or working tree (add, commit, checkout,
reset, stash, restore, merge, rebase, push, npm install, test runs).
CLAUDE.md is already in context: apply its rules, do not restate them.

## 0. Base reference
Optional argument: a Git base ref (branch, tag or commit). Default: `main`.
Call it `<base>` below. Check it with `git rev-parse --verify <base>`; if it
does not resolve, report that and stop.

## 1. Collect the changes
- `git status --short`
- Branch commits: `git log --oneline <base>..HEAD` and `git diff <base>...HEAD`
- Staged: `git diff --cached`
- Unstaged: `git diff`
- Untracked: from `git status --short` (`??`), Read only the relevant ones:
  source, tests, specs, contracts, config. Skip build output, logs,
  databases, reports and dependencies.
Label every change with its source (commit / staged / unstaged / untracked).
If all are empty, say "No changes to analyze" and stop.

## 2. Consult context only when relevant
- API routes, request/response shapes, status codes → contracts/openapi.yaml
- Shared types → contracts/types.ts
- User-visible behaviour → the matching specs/<feature>.md
- DB code → server/src/db.ts
- Existing tests → `*.test.ts` next to changed files, tests/e2e
Skip any source that the diff does not touch.

## 3. Analyze
- Map each change to components: server, web, contracts, tests, config.
- Grep callers and consumers of changed symbols.
- Compare behaviour with the contract and spec ACs.
- Check the CLAUDE.md rules (contract ownership, tests for changed logic).

## Severity
- Critical: contract break, data loss, unsafe schema migration.
- High: behaviour contradicts a spec AC or the contract's error shape.
- Medium: changed logic without tests, unhandled edge case.
- Low: naming, dead code, style.

## Evidence rule
Every finding cites `file:line` and the diff hunk, contract or spec line it
rests on. Anything you cannot verify goes under Questions, not Risks.

## Report format (always use exactly these sections, in this order)
## Code change analysis: `<branch>` vs `<base>`
### Summary
1–3 lines: branch, base ref, commit count, files changed by source.
### Affected components
| Component | Files | Source | Impact |
### Risks
| Severity | Finding | Evidence |
Write "None found" if empty.
### Contract compliance
OK, or each violation with evidence.
### Recommended tests
| Level (unit/integration/e2e) | Scenario | Spec AC / reason | Exists? |
### Questions
Unverifiable points; candidates for tasks/blocked.md.
