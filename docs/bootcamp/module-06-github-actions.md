# Module 06 — GitHub Actions: continuous integration case study

**Objective:** run type checks, the web build, unit/integration tests and Playwright E2E tests
automatically on every Pull Request, with least-privilege permissions and downloadable test results.

> **Evidence status:** the configuration below was read from the repository at commit `dd68b9b`. Items
> marked _Pending_ have no recorded evidence yet and must not be read as passed.

## What CI is
Continuous integration (CI) checks each proposed change in a clean, shared environment. It catches
problems that a developer's machine can hide, such as missing dependencies or stale build output.
This workflow only verifies: it doesn't deploy, publish or merge anything.

## Architecture
```mermaid
flowchart TD
    A[PR opened, updated or reopened] --> B[CI workflow]
    B --> C{Older run for this PR?}
    C -->|Yes| D[Cancel older run]
    C -->|No| E
    D --> E[Job: checks]
    E --> F[npm ci, type checks, web build, unit tests]
    F -->|Exit code 0| G[Job: e2e]
    F -->|Non-zero| H[checks fails, e2e is skipped]
    G --> I[npm ci, install Chromium, Playwright]
    I --> J[Upload results, pass or fail]
```

## Workflow YAML
The file is `.github/workflows/ci.yml`. GitHub reads workflows from that folder.

| Key | Level | Purpose |
|---|---|---|
| `name` | Workflow or step | Label shown in the GitHub UI |
| `on` | Workflow | Events that start a run |
| `permissions` | Workflow | Access granted to `GITHUB_TOKEN` |
| `concurrency` | Workflow | Which runs replace each other |
| `jobs` | Workflow | Groups of steps, each on its own runner |

## Triggers
```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```
- `opened`: the PR is created. `synchronize`: its head branch gets new commits. `reopened`: a closed PR is reopened.
- There is no `push` trigger, so a push to a branch without a PR, or directly to `main`, starts nothing.
- There is no branch filter, so PRs against any base branch run CI.
- By default the checkout is GitHub's test merge of the PR into its base, not the head commit alone.

## Jobs, steps and runners
| Job | Runner | Timeout | Depends on | Purpose |
|---|---|---|---|---|
| `checks` | `ubuntu-24.04` | 10 min | — | Static analysis, build, unit/integration tests |
| `e2e` | `ubuntu-24.04` | 20 min | `checks` | Browser tests and result upload |

- A **job** runs on a fresh GitHub-hosted virtual machine, the **runner**. Jobs don't share files, so
  each one checks out the code and installs dependencies again.
- **Steps** run in order on the same runner. By default, a failed step skips the remaining ones.
- `ubuntu-24.04` is pinned instead of `ubuntu-latest`, so the OS version doesn't change unexpectedly.

### `uses`, `with` and `run`
```yaml
- uses: actions/setup-node@v6
  with:
    node-version: 20
    cache: npm
- run: npm ci
```
- `uses` runs a published action at a given version.
- `with` passes inputs to that action.
- `run` executes a shell command.

| Action | Used for |
|---|---|
| `actions/checkout@v6` | Getting the repository code |
| `actions/setup-node@v6` | Installing Node.js 20 and restoring the npm cache |
| `actions/upload-artifact@v6` | Storing the Playwright results |

## Job ordering with `needs`
```yaml
e2e:
  needs: checks
```
`e2e` starts only after `checks` succeeds. This avoids spending browser-test time on code that doesn't
compile. The trade-off is that a `checks` failure hides any E2E failure until it's fixed.

## Variables, secrets and `GITHUB_TOKEN`
| Kind | Syntax | Use in this workflow |
|---|---|---|
| Context value | `${{ github.event.pull_request.number }}` | Yes, in the concurrency group |
| Environment variable | `env:` / `$NAME` | None defined; the runner sets `CI=true` |
| Configuration variable | `${{ vars.NAME }}` | None |
| Secret | `${{ secrets.NAME }}` | None |

- `CI` matters here: `tests/e2e/playwright.config.ts` sets `forbidOnly: !!process.env.CI`, so a
  leftover `test.only` fails the run.
- The E2E ports and database paths come from that same config file, not from the workflow.
- `GITHUB_TOKEN` is a temporary token that GitHub creates for each job. Nobody has to store it.
  `actions/checkout` uses it by default even though the workflow never names it.

### Permissions
```yaml
permissions:
  contents: read
```
The token can read repository contents. Other configurable permissions are set to none, so it can't push
code, comment on PRs or create releases. Each checkout also sets `persist-credentials: false`, so the
token isn't left available to later git commands.

## Dependencies: `npm ci` and caching
- `npm ci` installs exactly what `package-lock.json` specifies. It deletes any existing `node_modules`
  and fails if the lockfile and `package.json` disagree.
- `cache: npm` stores npm's download cache, keyed by the lockfile. It doesn't store `node_modules`, so
  `npm ci` still runs every time.
- Playwright's browser isn't cached: `e2e` downloads Chromium and its system packages on each run.

## Concurrency
```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```
Each PR has its own group. A new push cancels that PR's unfinished run and leaves other PRs alone.

## Static analysis
```yaml
- name: Typecheck server
  run: npm exec -w server -- tsc --noEmit
- name: Typecheck and build web
  run: npm run build -w web
```
- The server has no build script, so `tsc` is called directly. It covers `server/src`.
- The web build script is `tsc && vite build`, so a type error stops the build.
- The repository has no linter, so static analysis here means TypeScript only.

## Tests
| Step | Command | Scope |
|---|---|---|
| Test server | `npm run test:server` | Vitest, with supertest for the API |
| Test web | `npm run test:web` | Vitest |
| Run E2E | `npm run test:e2e` | Playwright on Chromium |

Playwright starts its own servers on ports 3001, 3002 and 5173. It uses one worker and no retries, so a
flaky test fails the job instead of being hidden.

The browser is installed with `npm run e2e:install -- --with-deps`. The `--` passes `--with-deps` to
`playwright install chromium`, which also installs the Linux packages Chromium needs.

## Artifacts
```yaml
- name: Upload Playwright results
  if: ${{ !cancelled() }}
  uses: actions/upload-artifact@v6
  with:
    name: playwright-results
    path: |
      playwright-report/
      test-results/
      reports/results/
    if-no-files-found: ignore
    retention-days: 7
```
| Path | Content |
|---|---|
| `playwright-report/` | HTML report |
| `test-results/` | Traces and screenshots of failed tests |
| `reports/results/` | JSON results |

- `!cancelled()` runs the upload after a failed test too, which is when the report is most useful.
- `if-no-files-found: ignore` means a green upload step **doesn't prove that an artifact exists**.
  Check the run's **Artifacts** section.

## Exit codes
A command reports its result through its exit code: `0` is success and anything else is failure. A
non-zero code fails the step and then the job. No step uses `continue-on-error`, so no failure is ignored.

| Failure | Effect |
|---|---|
| Type error, build error or failed unit test | `checks` fails and `e2e` is skipped |
| Failed E2E test | `e2e` fails, and the upload still runs |
| Job exceeds its timeout | GitHub stops the job |

A failed check doesn't block merging by itself. That needs a branch protection rule or ruleset that
requires the check, which is configured in GitHub and wasn't verified here.

## Observed results
### Local
| Check | Exit code | Result |
|---|---|---|
| `npm ci` | _Pending_ | _Pending_ |
| Typecheck server | _Pending_ | _Pending_ |
| Typecheck and build web | _Pending_ | _Pending_ |
| `npm run test:server` | _Pending_ | _Pending_ |
| `npm run test:web` | _Pending_ | _Pending_ |
| `npm run test:e2e` | _Pending_ | _Pending_ |

### GitHub
| Item | Result |
|---|---|
| Pull Request / run URL | _Pending_ |
| Commit tested | _Pending_ |
| `checks` conclusion and duration | _Pending_ |
| `e2e` conclusion and duration | _Pending_ |
| `playwright-results` artifact | _Pending_; not confirmed |
| Annotations or warnings | _Pending_ |

### Actions v4 runtime warning
_Pending:_ no run log was available to confirm whether this warning appeared. GitHub can show a
deprecation warning when an action targets an older Node.js runtime, as v4 of these actions does (Node.js 20).
The committed workflow uses v6 of all three. This runtime is the one that executes the **action itself**. It is
separate from `node-version: 20`, which sets the Node.js version for the project's commands.

## Security considerations
- The workflow uses `pull_request`, not `pull_request_target`. PR code is untrusted, and
  `pull_request_target` would run with the base repository's secrets and potentially a write token.
- The token is read-only, no secrets are used and checkout credentials aren't persisted.
- `npm ci` runs dependency install scripts, so a malicious package could execute code on the runner.
- Actions are pinned to major tags such as `@v6`, which can move. Pinning to a full commit SHA is stricter.
- Artifacts can be downloaded by people with read access to the repository. Never write secrets to
  reports, traces or screenshots.

## Limitations
- CI runs only for PRs. GitHub doesn't run `pull_request` workflows while the PR has merge conflicts.
- Only Linux, Node.js 20 and Chromium are covered.
- There is no linting, coverage threshold, dependency audit or deployment.
- Artifacts expire after 7 days, so any evidence worth keeping must be recorded elsewhere.

## Steps to reproduce
### Locally
Use Node.js 20 and keep ports 3001, 3002 and 5173 free. From the repo root, run one command at a time
and stop at the first failure:
```bash
npm ci
npm exec -w server -- tsc --noEmit
npm run build -w web
npm run test:server
npm run test:web
npm run e2e:install
npm run test:e2e
```
To see the exit code of the last command, use `$LASTEXITCODE` in PowerShell or `echo $?` in Bash.
A local pass on Windows or macOS doesn't guarantee a pass on the Ubuntu runner.

### On GitHub
1. Push a branch containing `.github/workflows/ci.yml` and open a PR.
2. Open the PR's **Checks** tab and select the **CI** run.
3. Confirm that `checks` finishes before `e2e` starts, and review any annotations.
4. On the run's summary page, check **Artifacts** for `playwright-results` and download it.
5. Push another commit while a run is in progress and confirm that the older run is cancelled.
