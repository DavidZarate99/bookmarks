# Module 03 — Subagents: case study

**Objective:** use two specialized subagents, each with a narrow role and an isolated context, to go
from a code change to a regression test. The main session only delegates, normalizes and relays.

## Roles and tools
| Agent | Role | Tools (from `.claude/agents/*.md`) |
|---|---|---|
| Main session | Delegates, picks the finding, adapts its format, reports to the user | All |
| `code-reviewer` | Reviews the changes against `HEAD`; read-only | Read, Grep, Glob, read-only `git` (status, diff, log, show, merge-base, rev-parse) |
| `test-engineer` | Turns the findings into regression tests; writes test files only | Read, Write, Edit, Bash, Grep, Glob (model: sonnet) |

## Constraints given to the agents
- `code-reviewer`: compare against `HEAD`, modify nothing, run no tests.
- `test-engineer`: work only on the rows it is given. Never change application code, `/contracts` or
  specs. Never weaken an existing test. Put new tests in a `describe("regression")` block named
  `"<ID>: <behaviour>"`. Assert what the spec requires, not the buggy output.
- No commits in this exercise. The agent file allows commits when the tests pass; the prompt overrode
  that. Also, CLAUDE.md rule 4 forbids committing failing tests. Only the main session delegates.

## Isolated context and skill reuse
Each subagent starts fresh. It knows only its agent file and the prompt the main session writes.
- `code-reviewer` used the reusable **`code-change-analysis`** skill (commit 777805a). The skill
  checks the diff against CLAUDE.md, the contracts and the specs.
- `test-engineer` never saw the review; it got one row of the findings table in its prompt.
- Isolation at work: the main session wrongly said the tree was clean (startup git snapshot);
  `code-reviewer` checked for itself and found an unstaged change.

## Controlled defect
One-line unstaged change in `web/src/search.ts:20` that strips the URL fragment before matching:
```diff
-  const url = foldAscii(bookmark.url);
+  const url = foldAscii(bookmark.url.split("#")[0]);
```

## Real findings (code-reviewer)
`code-reviewer` returned findings without IDs. The main session added R1–R3 afterwards.
| ID | Severity | Finding | Evidence |
|---|---|---|---|
| R1 | High | Client and server disagree: a term that is only in the URL fragment matches on the server but not in `matchesSearch` | `specs/search.md` D21 (l. 243), D17 (l. 35), l. 116; `server/src/bookmarks.ts:198` (`LIKE` on full url); contract v0.5.0 `search` |
| R2 | Medium | No test covers `#` in URLs | `web/src/search.test.ts` |
| R3 | Low | Doc comment says "full url" but the code no longer searches it | `web/src/search.ts:10` vs l. 20 |

## Handoff and severity normalization
`test-engineer` expects input in this format: `ID | file:line | severity | defect | evidence | suggested test`.
For that, the main session:
- sent **only R1**;
- added `file:line` (`web/src/search.ts:20`), which came from the diff hunk;
- kept the reviewer's original `High` (shown to the user as "Alta"; only the translation was undone).

```mermaid
sequenceDiagram
    actor U as User
    participant M as Main session
    participant CR as code-reviewer
    participant TE as test-engineer
    U->>M: Review changes vs HEAD
    M->>CR: Prompt (base HEAD, read-only)
    CR->>CR: code-change-analysis skill + git diff
    CR-->>M: Findings table (R1–R3 added by M)
    U->>M: Delegate R1 only
    M->>TE: R1 row in input format (severity High)
    TE->>TE: Add regression test, npm run test:web
    TE-->>M: RED: 1 failed / 177 passed
    U->>U: Restore search.ts, rerun web tests
    Note over U: GREEN: 178 passed, 0 failed (user-reported)
```

## Generated test
Added to the end of `web/src/search.test.ts`; existing tests unchanged:
```ts
describe("regression", () => {
  it("R1: matches a term that is in the url fragment (full url searched as stored)", () => {
    const b = bm("Docs", "https://x.dev/a#section");
    expect(matchesSearch(b, "section")).toBe(true);
    expect(matchesSearch(b, "#section")).toBe(true);
    expect(matchesSearch(bm("Docs", "https://x.dev/a#Intro"), "#intro")).toBe(true);
  });
});
```

## RED (actual test-engineer result, `npm run test:web`; output trimmed by the agent)
```
 × regression > R1: matches a term that is in the url fragment (full url searched as stored)
   → expected false to be true   (src/search.test.ts:98:41, the "section" assertion)
 Test Files  1 failed | 2 passed (3)
      Tests  1 failed | 177 passed (178)
```

## GREEN
Fix: restore `web/src/search.ts` to `HEAD` (undo the defect) and keep the new test in
`web/src/search.test.ts`. User-reported result: **178 passed, 0 failed, 7.10 s** (not run in this
session). When this file was written, `git status` still showed `web/src/search.ts` as modified.

## Limits
- Only the web suite ran. The server suite (`npm run test:server`) and E2E (`npm run test:e2e`) were
  **not** run.
- The constraints live in the agent files and the prompts. They are instructions, **not a security
  sandbox**. A tool list narrows what an agent can do, but nothing enforces "test files only" or
  "no commit": `test-engineer` has a general `Write` tool and an unrestricted `Bash`.
