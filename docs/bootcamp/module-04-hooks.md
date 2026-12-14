# Module 04 — Hooks: case study

**Objective:** type-check the web app automatically after every Claude edit to a TypeScript file and
feed the result back to Claude. Proven with a controlled type error that was then restored.

## Execution lifecycle, PostToolUse and the `Edit|Write` matcher
The model picks a tool call, the harness runs it, and the result goes back to the model. Hooks are
commands that the **harness** runs at set points in that loop; the model cannot skip them.
`PostToolUse` fires after a tool succeeds, and its `matcher` (a regex on the tool name) is `Edit|Write`.
**PostToolUse detects and reports errors, but it does not prevent or undo an edit already made.**

## Hooks configuration in `.claude/settings.json`
```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write", "hooks": [ { "type": "command",
  "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"", "timeout": 120 } ] } ] } }
```
`$CLAUDE_PROJECT_DIR` is the repo root. `timeout` (in seconds) caps the whole hook.

## Validation script (`.claude/hooks/validate-code.mjs`)
- **What it does:** reads the event, checks the file is in scope, runs
  `npm exec -w web -- tsc --noEmit`, and classifies the result. It reports only: no fixes, reverts,
  git actions or tests.
- **JSON on stdin:** it uses `tool_input.file_path` (missing → exit 0) and falls back to `cwd`
  when `CLAUDE_PROJECT_DIR` isn't set. Invalid JSON → exit 1.
- **Scope:** `.ts`/`.tsx` under `web/src/` only. `tsc` still checks the whole `web` workspace.
- **Time limit:** `tsc` gets 100 s, below the 120 s hook timeout, so a slow run ends with the
  script's own error message.

| Exit | Meaning | What Claude Code does |
|---|---|---|
| 0 | Passed, or file out of scope | Success. stdout is not shown to the model |
| 1 | Infrastructure error: bad JSON, npm/tsc failure, timeout, no `error TS` line | Non-blocking. stderr goes to the user |
| 2 | TypeScript errors | Blocking. stderr is fed back to Claude |

## Windows and macOS compatibility design
- The hook runs `node script.mjs`, so no `.sh`/`.ps1` and no particular shell is needed.
- Paths are made relative to the repo root and `path.sep` becomes `/` before the scope check.
- `spawnSync` gets one command string with `shell: true`, which finds `npm.cmd` (Windows) or `npm`
  (macOS). `windowsHide: true` hides the console window.
- Run on Windows 11 only. macOS support is by design, not tested.

## Controlled TypeScript error introduced
`web/src/search.ts` already held the uncommitted Module 03 change
`foldAscii(bookmark.url.split("#")[0])`. **Initial TypeScript check: exit 0.**
The line named in the prompt (`foldAscii(bookmark.url)`) wasn't in the working tree, so the same
annotation went on the real line, using `Edit` only and with no manual validation:
```ts
const url: number = foldAscii(bookmark.url.split("#")[0]);
```

## Actual automatic Hook execution
The hook exited 2 and Claude received this blocking feedback:
```
[validate-code] TypeScript check FAILED after editing web/src/search.ts
src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
[validate-code] Errors were reported only; no automatic fixes were applied.
```
- **TS2322:** the error introduced on purpose: a `string` assigned to a `number`.
- **TS2339:** a knock-on error, since a `number` has no `.includes`.
- The edit stayed on disk: the hook reported it but did not revert it.

## Application code restoration
A second `Edit` put back `const url = foldAscii(bookmark.url.split("#")[0]);`.
- **No Hook error was reported after the restore.** The successful automatic check showed **no
  explicit message**: its stdout line on exit 0 never reaches the model.
- **The final independent TypeScript check gave exit 0** and confirmed the result.
- **No application code changes remain from this exercise.** `git diff` shows only the earlier
  Module 03 line. Nothing was committed.

```mermaid
flowchart TD
    A[Claude calls Edit/Write] --> B[Harness writes the file]
    B --> C{Matcher Edit or Write?}
    C -- no --> Z[No hook]
    C -- yes --> D[validate-code.mjs<br/>event JSON on stdin]
    D --> E{Valid JSON and .ts/.tsx<br/>under web/src?}
    E -- bad JSON --> X1[exit 1: stderr to user]
    E -- out of scope --> OK[exit 0: no check]
    E -- yes --> G[tsc --noEmit on web]
    G -- no errors --> P0[exit 0: silent to the model]
    G -- error TSxxxx --> E2[exit 2: stderr to Claude]
    G -- timeout / spawn failure --> X1
    E2 --> R[Claude reports errors<br/>file stays edited]
```

## Lessons learned and limitations
- `PostToolUse` detects problems; it doesn't prevent them. Blocking would need `PreToolUse`, which
  can't type-check code that hasn't been written yet.
- On success the model sees nothing, so silence is the only signal. Confirming with a separate run
  was worth it.
- Prompts can drift from the working tree. Read the real file before editing.
- A whole-project `tsc` also reports knock-on errors (TS2339), so read the root cause first.
- Each in-scope edit runs a full `tsc`: fine at this size, slower on large projects.
- The server workspace, `/tests` and `/contracts` are not checked.
- Only TypeScript was checked. No unit, integration or E2E tests were run.
