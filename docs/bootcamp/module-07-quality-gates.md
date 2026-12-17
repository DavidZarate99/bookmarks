# Module 07 — Automated Validation & Quality Gates: case study

**Objective:** turn the Module 06 CI workflow into an enforceable quality gate. Each Pull Request gets
machine-readable test reports and a readable summary, and `main` rejects changes whose required checks
haven't passed. A controlled failure shows the gate closing and reopening.

> **Evidence status:** workflow snippets were read from `.github/workflows/ci.yml` at commit `0abfc5c`.
> The execution evidence comes from [`miguelmuuklabs/bookmarks`](https://github.com/miguelmuuklabs/bookmarks),
> whose workflow reaches the same goal with a **different `ci.yml`**. See
> [Two repositories, two workflow versions](#two-repositories-two-workflow-versions) before applying a
> result to this repository. Items marked _Pending_ have no recorded evidence and must not be read as passed.

## Contents
1. [Automated validation fundamentals](#automated-validation-fundamentals)
2. [Quality gates](#quality-gates)
3. [Execution statuses](#execution-statuses)
4. [Status checks and required status checks](#status-checks-and-required-status-checks)
5. [Pipeline architecture](#pipeline-architecture)
6. [npm argument forwarding and reporters](#npm-argument-forwarding-and-reporters)
7. [JUnit XML reporting](#junit-xml-reporting)
8. [Playwright reporting](#playwright-reporting)
9. [Artifacts and retention](#artifacts-and-retention)
10. [Step identifiers and outcomes](#step-identifiers-and-outcomes)
11. [Execution summary](#execution-summary)
12. [Branch protection](#branch-protection)
13. [Exit codes and error annotations](#exit-codes-and-error-annotations)
14. [Controlled fault injection](#controlled-fault-injection)
15. [Recovery with `git revert`](#recovery-with-git-revert)
16. [Execution evidence](#execution-evidence)
17. [Node.js runtime deprecation warnings](#nodejs-runtime-deprecation-warnings)
18. [Security considerations](#security-considerations)
19. [Limitations](#limitations)
20. [Steps to reproduce](#steps-to-reproduce)
21. [Deliverables and conclusions](#deliverables-and-conclusions)

## Automated validation fundamentals
Automated validation runs the same checks on every change, in a clean environment, and reports a result
that doesn't depend on anyone's judgement. It has three separate parts:

| Part | Question it answers | In this project |
|---|---|---|
| Validation | Is the change correct? | Type checks, web build, Vitest, Playwright |
| Reporting | What happened, and where? | JUnit XML, Playwright reports, artifacts, summary |
| Enforcement | Can the change be merged? | Required status checks on `main` |

Module 06 delivered validation. Module 07 adds reporting in the workflow and enforcement in the GitHub settings.

## Quality gates
A **quality gate** is a condition that a change must meet before it can move forward. Here the condition
is: the `checks` and `e2e` jobs must satisfy GitHub's required-check rules on a PR that is up to date with `main`.

A gate has two halves, and neither works alone:

| Half | Where it lives | Without the other half |
|---|---|---|
| Signal | `.github/workflows/ci.yml` | A red check that anyone can merge past |
| Enforcement | Branch protection rule for `main` | A rule waiting for a check that never reports |

The purpose is to stop defects before they reach `main`, apply one standard to everyone and leave an audit trail.

## Execution statuses
| Status | Meaning | Typical cause here | If the check is required |
|---|---|---|---|
| `success` | Finished without a failure | Every step exited with `0` | Satisfied |
| `failure` | A step failed | Type error, failed test, `exit 1` | **Blocks** |
| `skipped` | Never ran | `e2e` when `checks` fails | **Satisfied**: GitHub accepts it |
| `cancelled` | Stopped before finishing | A newer push to the same PR | **Blocks** |

The surprising row is `skipped`. GitHub accepts `success`, `skipped` and `neutral` for a required check, so
"didn't run" can count as "didn't object". [Why a skipped `e2e` isn't a gate](#why-a-skipped-e2e-isnt-a-gate)
covers the consequence.

A check that never reports at all is a different case: it stays pending and blocks the merge.

## Status checks and required status checks
| | Status check | Required status check |
|---|---|---|
| What it is | A result attached to a commit | A status check named in a protection rule |
| Created by | A workflow job or an external app | A repository administrator |
| Effect of a failure | Information only | Merging is blocked |
| Scope | Any PR that runs the workflow | PRs into the protected branch |

GitHub matches a required check by **name**. Neither job in `ci.yml` sets `name`, so each check is named
after its job ID: `checks` and `e2e`. Renaming a job without updating the rule leaves the rule waiting for a
check that no longer exists.

## Pipeline architecture
```mermaid
flowchart TD
    A[PR opened, updated or reopened] --> B[Job: checks]
    B --> C[npm ci, type checks, web build]
    C --> D[Backend and frontend tests + JUnit XML]
    D --> E[Upload unit-test-results]
    E --> F[Checks summary]
    F --> G{checks result}
    G -->|success| H[Job: e2e]
    G -->|failure| I[e2e is skipped]
    H --> J[Playwright]
    J --> K[Upload playwright-results]
    K --> L[E2E summary]
    L --> M{Required checks satisfied?}
    I --> M
    M -->|Yes, and branch up to date| N[Merge enabled]
    M -->|No| O[Merge blocked]
```

| Job | Runner | Timeout | Depends on | Reports |
|---|---|---|---|---|
| `checks` | `ubuntu-24.04` | 10 min | — | JUnit XML, summary |
| `e2e` | `ubuntu-24.04` | 20 min | `checks` | HTML and JSON reports, traces, summary |

```yaml
e2e:
  needs: checks
```
`needs` makes `e2e` wait for `checks` and skips it unless `checks` succeeds. This saves browser time on code
that is already known to be broken. The trade-off is that an E2E failure stays hidden until `checks` is fixed.

Inside `checks`, the validation steps have no `if`, so the first failure skips the remaining ones. A type
error, for example, means that no tests run.

## npm argument forwarding and reporters
```yaml
- name: Test server
  id: test_server
  run: >-
    npm test -w server --
    --reporter=default
    --reporter=github-actions
    --reporter=junit
    --outputFile.junit=../reports/results/junit-server.xml
```
`--` ends npm's own options. Everything after it goes to the script, which is `vitest run`. Each nested npm
call consumes one `--`, so the number needed depends on how many npm processes are in the chain:

| Command | npm calls | `--` needed |
|---|---|---|
| `npm test -w server -- <flags>` | 1 | One (used here) |
| `npm run test:server -- -- <flags>` | 2: the root script calls `npm test -w server` | Two (used in the evidence repository) |
| `npm run test:server -- <flags>` | 2 | Wrong: the inner npm treats the flags as its own |

| Reporter | Output | Audience |
|---|---|---|
| `default` | Console log | Someone reading the job log |
| `github-actions` | Annotations on failed tests | PR reviewer |
| `junit` | XML file | Tools and the summary step |

- Naming any reporter turns off Vitest's defaults, so `default` and `github-actions` are listed explicitly.
- Vitest runs inside the workspace folder, so the output path starts with `../` to reach the repo root.
- `>-` folds the lines into one command.

## JUnit XML reporting
JUnit XML is a widely supported format for test results. This shortened example shows its shape; it isn't
real output:
```xml
<testsuites name="..." tests="3" failures="0" errors="0">
  <testsuite name="src/example.test.ts" tests="3" failures="0" errors="0" skipped="0">
    <testcase name="..." time="0.01" />
  </testsuite>
</testsuites>
```

| File | Produced by |
|---|---|
| `reports/results/junit-server.xml` | `Test server` |
| `reports/results/junit-web.xml` | `Test web` |

The summary step reads these files defensively. It adds up the `<testsuite>` elements only, because the root
repeats their totals, and it rejects a file that is missing, truncated or inconsistent:
```js
if (!xml.trimEnd().endsWith("</testsuites>")) throw new Error("incomplete report");
```
```js
if (count(root, "tests") !== totals.tests) throw new Error("totals do not match");
```
A rejected file appears as `not available`, never as zero failures.

**A JUnit report describes tests, not the workflow.** It can't record a type error, a failed upload or an
`exit 1` in another step. That is why it can be fully green inside a failed run.

## Playwright reporting
The reporters are set in `tests/e2e/playwright.config.ts`, so the workflow passes no flags:

| Reporter | Output | Use |
|---|---|---|
| `list` | Job log | Following progress |
| `html` | `playwright-report/` | Investigating a failure |
| `json` | `reports/results/playwright.json` | Source of the E2E summary |

The config also keeps traces and screenshots of failed tests in `test-results/`.

| JSON field | Meaning |
|---|---|
| `expected` | Tests that ended as expected, normally passed |
| `unexpected` | Tests that failed |
| `flaky` | Tests that failed and then passed on a retry |
| `skipped` | Tests that didn't run |

The config sets `retries: 0`, so a test can't be reported as flaky: an unstable test counts as `unexpected`
and fails the job. "0 flaky" therefore **isn't evidence of stability**. The summary also shows errors
outside any test, such as a web server that didn't start.

## Artifacts and retention
```yaml
- name: Upload unit test results
  if: ${{ !cancelled() }}
  uses: actions/upload-artifact@v6
  with:
    name: unit-test-results
    path: |
      reports/results/junit-server.xml
      reports/results/junit-web.xml
    if-no-files-found: warn
    retention-days: 14
```

| Artifact | Job | Content | Missing files | Retention |
|---|---|---|---|---|
| `unit-test-results` | `checks` | Two JUnit files | Warning | 14 days |
| `playwright-results` | `e2e` | HTML report, traces, screenshots, JSON | Ignored | 7 days |

- `!cancelled()` uploads results after a failure too, which is when they matter most.
- Neither setting fails the job when files are missing, so a green upload step doesn't prove that an artifact exists.
- A full run produces two artifacts. When `e2e` is skipped, only the `checks` artifact exists.
- Artifacts are temporary. Evidence worth keeping has to be recorded elsewhere, as this document does.

## Step identifiers and outcomes
An `id` lets later steps in the same job read a step's result:
```yaml
- name: Typecheck server
  id: typecheck_server
  run: npm exec -w server -- tsc --noEmit
```
```yaml
env:
  TYPECHECK_SERVER: ${{ steps.typecheck_server.outcome }}
```

| Job | Step IDs |
|---|---|
| `checks` | `typecheck_server`, `build_web`, `test_server`, `test_web` |
| `e2e` | `run_e2e` |

| Property | Value |
|---|---|
| `outcome` | Result **before** `continue-on-error` is applied |
| `conclusion` | Result **after** `continue-on-error` is applied |

They are the same here because no step uses `continue-on-error`. `outcome` is the safer choice: it would
still show a failure if someone added that option later.

| Condition | Runs after a failure | Runs after cancellation | Used by |
|---|---|---|---|
| Default, `success()` | No | No | Validation steps |
| `!cancelled()` | Yes | No | Uploads, E2E summary |
| `always()` | Yes | Yes | Checks summary |

## Execution summary
`GITHUB_STEP_SUMMARY` is the path of a file that GitHub provides to each step. Markdown appended to it
appears on the run's summary page:
```js
appendFileSync(env.GITHUB_STEP_SUMMARY, [
  "## Checks",
  "",
  `- **Pull Request:** #${env.PR_NUMBER}`,
```

| Summary | Contents |
|---|---|
| Checks | PR, commit, execution ID and attempt, status of four validations, JUnit totals |
| E2E | Playwright status, the four JSON counters, errors outside tests |

- The commit line shows both the head SHA and the merge commit, because CI tests GitHub's test merge of the PR into its base.
- The summary only informs. The required checks are the gate, not the table.
- It only knows the steps it lists. A failure in any other step doesn't appear in it.

## Branch protection
A **branch protection rule** sets the conditions for changing a branch. It is stored in the repository
settings, not in git, so cloning or forking the repository doesn't copy it.

The configuration recorded for `main` in `miguelmuuklabs/bookmarks`:

| Setting | Value | Effect |
|---|---|---|
| Require a pull request before merging | Enabled | No direct pushes to `main` |
| Require approvals | Disabled | No review needed; the gate is fully automated |
| Require status checks to pass | Enabled | Turns the checks into a gate |
| Required checks | `checks`, `e2e` | Both must satisfy the rule |
| Require branches to be up to date | Enabled | The PR must be tested against the latest `main` |
| Do not allow bypassing | Enabled | The rule applies to administrators too |
| Allow force pushes | Disabled | History can't be rewritten |
| Allow deletions | Disabled | The branch can't be deleted |

### How to configure it
1. Run the workflow on a PR at least once, so that GitHub can offer its checks in the search box.
2. Open **Settings → Branches** and add a classic branch protection rule.
3. Set the branch name pattern to `main`.
4. Enable **Require a pull request before merging** and clear **Require approvals**.
5. Enable **Require status checks to pass before merging** and **Require branches to be up to date before merging**.
6. Search for `checks` and `e2e` and add both.
7. Enable **Do not allow bypassing the above settings**.
8. Leave **Allow force pushes** and **Allow deletions** disabled, then save.

## Exit codes and error annotations
| Mechanism | What it does | Fails the step? |
|---|---|---|
| Exit code `0` | Reports success | No |
| Non-zero exit code | Reports failure | **Yes** |
| `echo "::error::message"` | Adds an error annotation to the run | **No** |
| `echo "::warning::message"` | Adds a warning annotation | No |

An annotation explains a failure and an exit code causes it. A script that prints `::error::` and then
exits with `0` leaves a green check beside a red message.

## Controlled fault injection
Controlled fault injection means breaking something on purpose to prove that a control reacts. Without it,
a gate that has only ever been green might simply not be connected.

### Why two Pull Requests
| | PR #7: official | PR #8: experimental |
|---|---|---|
| Link | [PR #7](https://github.com/miguelmuuklabs/bookmarks/pull/7) | [PR #8](https://github.com/miguelmuuklabs/bookmarks/pull/8) |
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Holds the permanent implementation | Demonstrates blocking and recovery |

- The protection rule covers `main` only. PR #7 targets the Module 06 branch, so it runs the checks but
  can't demonstrate that they block a merge. That needed a PR against `main`.
- Keeping the experiment separate leaves the failure and its revert out of the official PR's history.
- PR #7 stays small, because it shows only what changed since Module 06.

### The injected failure
Commit `88290eb` added one step at the end of the `checks` job:
```yaml
- name: Controlled quality gate failure
  run: |
    echo "::error::Intentional quality gate failure"
    exit 1
```
The failure was introduced in **the workflow, not in the application tests**. No application code, test or
contract changed. This isolates the variable: the only possible cause of the red check is the injected step,
and no test had to be falsified.

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant PR as PR 8
    participant CI as GitHub Actions
    participant Rule as main protection rule
    Dev->>PR: Push 88290eb (exit 1)
    PR->>CI: Start run 50081451695
    CI-->>Rule: checks failure, e2e skipped
    Rule-->>PR: Merge blocked
    Dev->>PR: Push revert 9b4b83f
    PR->>CI: Start run 50082067689
    CI-->>Rule: checks success, e2e success
    Rule-->>PR: Merge enabled
```

### Why the JUnit results are green in a failed run
The order of the steps in `checks` explains it:

| Order | Step | Result in the failed run |
|---|---|---|
| 1 | Backend tests | 215 passed, JUnit file written |
| 2 | Frontend tests | 178 passed, JUnit file written |
| 3 | Upload JUnit files | One artifact |
| 4 | Write summary | Lists only the validations above |
| 5 | Controlled quality gate failure | `exit 1`, so the job fails |

The tests had already passed and their reports were already written when step 5 failed. The reports are
correct: the tests did pass, and the job did fail. The injected step has no `id` and runs after the summary, so
the summary doesn't show it either. **Read the job's conclusion to know whether a change may be merged, and
the reports to find out why.**

### Why a skipped `e2e` isn't a gate
In the failed run `e2e` was `skipped`. GitHub accepts a skipped job as satisfying a required check, so
**`checks: failure` is what blocked the merge**, not `e2e: skipped`.

| Required checks | `checks` fails and `e2e` is skipped |
|---|---|
| `checks` and `e2e` (the recorded configuration) | Blocked by `checks` |
| `e2e` only | **Not blocked**: a broken change could be merged |

This is why both jobs must be required, even though `e2e` already depends on `checks`. The second row follows
from GitHub's documented behaviour and wasn't tested here.

## Recovery with `git revert`
```bash
git revert --no-edit 88290eb
git push
```
`git revert` adds a new commit that undoes an earlier one. `--no-edit` accepts the default message.

| | `git revert` | `git reset` + force push |
|---|---|---|
| History | Keeps the failure and the fix | Erases the failure |
| Force push | Not needed | Needed |
| Safe on a shared branch | Yes | No |
| Audit trail | Complete | Lost |

The result is commit `9b4b83f`. Its `ci.yml` has the same git blob hash (`b25cb14`) as the official branch, so
the revert restored the file exactly. The push triggered the `synchronize` event and a new run, and the merge
button became available. No setting was changed and no rule was bypassed.

## Execution evidence
### How each item was verified
| Label | Meaning |
|---|---|
| **Git** | Read directly from the repository's commits and refs while writing this document |
| **Recorded** | Observed in the GitHub UI by the module's author and supplied for this document; not re-queried |
| _Pending_ | No evidence available |

### Runs
| | Successful | Fault injection | Recovery |
|---|---|---|---|
| Execution | [50078919767](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767) | [50081451695](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695) | [50082067689](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689) |
| Pull Request | [#7](https://github.com/miguelmuuklabs/bookmarks/pull/7) | [#8](https://github.com/miguelmuuklabs/bookmarks/pull/8) | [#8](https://github.com/miguelmuuklabs/bookmarks/pull/8) |
| `checks` | success | **failure** | success |
| `e2e` | success | **skipped** | success |
| Backend tests | 215 passed | 215 passed | _Pending_ |
| Frontend tests | 178 passed | 178 passed | _Pending_ |
| Playwright | 136 passed | Not run | 136 expected, 0 unexpected, 0 flaky, 0 skipped |
| Artifacts | 2 | 1 | 2 |
| Duration | `checks` 36 s, `e2e` 2 min 6 s | 27 s total | 2 min 12 s total |
| Merge | _Pending_ | **Blocked** | Enabled |

Every value in this table is **Recorded**. The successful run totals 215 + 178 + 136 = **529 passed tests**.
The recovery run's unit test counts weren't supplied, but its `checks` job succeeded.

For the blocked merge, GitHub displayed:
> Merging is blocked due to failing merge requirements.

### Commits
| Item | Value | Source |
|---|---|---|
| Implementation | `833a53c` | Git |
| Injected failure | `88290eb`, which changes only `ci.yml` | Git |
| Revert | `9b4b83f`, whose message names `88290eb` | Git |
| `ci.yml` after the revert | Identical to the official branch | Git |
| Commit tested by the fault injection run | `88290eb` | Recorded |
| Commits tested by the other two runs | _Pending_; not supplied | — |

### Two repositories, two workflow versions
This document lives in a repository whose `origin` is `DavidZarate99/bookmarks`. It has the same branch names
and the same PR #7 and PR #8 structure, but **different commits and a different `ci.yml`**.

| Aspect | This repository (`0abfc5c`) | Evidence repository (`833a53c`) |
|---|---|---|
| Actions | `@v6` | `@v4` |
| Runner | `ubuntu-24.04` | `ubuntu-latest` |
| `checks` timeout | 10 min | 15 min |
| Checkout credentials | `persist-credentials: false` | Default |
| Forwarding | `npm test -w server -- …` | `npm run test:server -- -- …` |
| Vitest reporters | `default`, `github-actions`, `junit` | `default`, `junit` |
| After a failed validation | Remaining validations are skipped | Remaining validations still run |
| Checks summary | `always()` | `!cancelled()` |
| Artifact names | `unit-test-results`, `playwright-results` | Include the PR number and attempt |
| Playwright retention | 7 days | 14 days |
| Fault commit / revert | `df0465a` / `f1d4cad` | `88290eb` / `9b4b83f` |

- **What carries over:** the server code, contracts and E2E tests are identical in both. On the web side only
  one unit test's body and the stylesheet differ. The job names, the `needs` dependency and the injected step
  also match, so the gate should behave the same way.
- **What doesn't:** durations, annotations and the rendered summary belong to the other workflow.

| Evidence for this repository | Result |
|---|---|
| PR #7 and PR #8 exist with heads `0abfc5c` and `f1d4cad` | Verified from git refs |
| Run results, artifacts and summary of the current `ci.yml` | _Pending_ |
| Branch protection on `main` | _Pending_ |

## Node.js runtime deprecation warnings
Two unrelated Node.js versions are involved:

| | Actions runtime | Project Node.js |
|---|---|---|
| Runs | The action's own code, such as `checkout` | `npm ci`, `tsc`, Vitest, Playwright |
| Chosen by | The action's author, in its `action.yml` | `node-version: 20` in the workflow |
| Changed by | Upgrading the action's version | Editing `node-version` |

The recorded runs showed deprecation warnings about the Node.js runtime. Their workflow uses `@v4` of
`checkout`, `setup-node` and `upload-artifact`, which target the Node.js 20 runtime that GitHub is retiring.

- The warning is **about the actions, not the application**. It didn't fail any job.
- Changing `node-version` wouldn't remove it. Upgrading the actions does.
- This repository's `ci.yml` already uses `@v6` of all three, which target Node.js 24, so the warning isn't
  expected here. That is _Pending_ confirmation from a run.
- Separately, Node.js 20 reached end of life in April 2026. Upgrading the project's own version is a different
  task that needs its own testing.

The exact text of the warnings wasn't supplied, so it isn't quoted.

## Security considerations
- **The PR can edit its own gate.** `pull_request` runs the workflow from the PR's version of `ci.yml`. The
  injected failure relied on this, and a PR could equally delete the tests and still report a green `checks`.
  With approvals disabled, nothing forces a person to notice. Requiring a code owner review for
  `.github/workflows/` would close this gap.
- The token is limited to `contents: read`, no secrets are used and checkout credentials aren't persisted.
- PR values reach the summary script through `env`, and the heredoc is quoted (`<<'EOF'`). The shell never
  interprets them as code.
- Actions are pinned to major tags, which can move. Pinning to a full commit SHA is stricter.
- Artifacts and summaries are visible to people with read access. Never write secrets to them.
- Disabling bypass protects against mistakes, but an administrator can still edit or delete the rule.

## Limitations
### Of the evidence
- The runs, settings and merge states are **Recorded**, not independently re-queried.
- **The artifacts weren't downloaded or inspected.** Only their number is known. Statements about their contents
  come from the workflow configuration.
- No tests were run while writing this document.
- The evidence doesn't cover a real test failure, a cancelled run, an outdated branch or a bypass attempt.

### Of the gate
- It covers `main` only. Other branches run the checks but don't enforce them.
- It proves that the existing tests pass, not that they are sufficient. There is no coverage threshold, linter or
  dependency audit.
- Only Linux, Node.js 20 and Chromium are covered.
- Requiring up-to-date branches means that each merge into `main` forces the other open PRs to update and rerun.

## Steps to reproduce
These steps use this repository's workflow. Replace `<fault-sha>` with the hash of your own commit:
`88290eb` exists only in the evidence repository.

### 1. Validate locally
Use Node.js 20 and keep ports 3001, 3002 and 5173 free:
```bash
npm ci
npm exec -w server -- tsc --noEmit
npm run build -w web
npm test -w server -- --reporter=default --reporter=junit --outputFile.junit=../reports/results/junit-server.xml
npm test -w web -- --reporter=default --reporter=junit --outputFile.junit=../reports/results/junit-web.xml
npm run e2e:install
npm run test:e2e
```
The reports are written to `reports/results/`, which git ignores.

### 2. Confirm a successful run
1. Push `bootcamp/module-07-quality-gates` and open a PR into `bootcamp/module-06-github-actions`.
2. Wait for `checks` and `e2e` to succeed.
3. On the run's summary page, check both summaries and confirm that there are two artifacts.

### 3. Protect `main`
Follow [How to configure it](#how-to-configure-it).

### 4. Inject the failure
```bash
git switch bootcamp/module-07-quality-gates
git switch -c bootcamp/m07-fault-injection
```
Add the [injected step](#the-injected-failure) at the end of the `checks` job, at the same indentation as the
other steps. Then:
```bash
git add .github/workflows/ci.yml
git commit -m "test: inject controlled quality gate failure"
git push -u origin bootcamp/m07-fault-injection
```
Open a PR into `main`. Expect `checks` to fail, `e2e` to be skipped, one artifact and a blocked merge.

### 5. Recover
```bash
git revert --no-edit <fault-sha>
git push
```
Expect both checks to succeed, two artifacts and an enabled merge button.

To confirm that the workflow was fully restored, run this command. It should print nothing:
```bash
git diff bootcamp/module-07-quality-gates -- .github/workflows/ci.yml
```

### 6. Clean up
Close the experimental PR without merging it. Its branch contains all the earlier module work, so merging it
would put those commits in `main`.

## Deliverables and conclusions
| Deliverable | Status |
|---|---|
| JUnit and Playwright reporting, artifacts and summaries in `ci.yml` | Implemented in `0abfc5c` |
| Successful run with 529 passed tests | Recorded in the evidence repository |
| Branch protection on `main` | Recorded in the evidence repository |
| Merge blocked by a controlled failure | Recorded in the evidence repository |
| Recovery without rewriting history | Recorded; commits verified in git |
| The same evidence for this repository's `ci.yml` | _Pending_ |
| This document | `docs/bootcamp/module-07-quality-gates.md` |

- **A red check isn't a gate.** It becomes one when a protection rule requires it.
- **A gate needs a failure test.** The blocked merge is stronger evidence than any number of green runs.
- **Reports and conclusions answer different questions.** Green tests and a failed job can both be true.
- **`skipped` isn't `success`, but GitHub accepts it as if it were.** Require every job that matters.
- **Recovery should leave a trace.** `git revert` kept both the failure and the fix in the history.
