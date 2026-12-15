# Module 05 — MCP: GitHub integration case study

**Objective:** connect Claude Code to GitHub through a project-scoped, read-only MCP server, then use
it to list Issues and Pull Requests and to review a Pull Request from its remote context.

## MCP fundamentals
The Model Context Protocol (MCP) is an open standard for connecting AI applications to external
systems. A server can expose three things:
- **Tools:** functions the model can call, such as `list_issues`.
- **Resources:** data the client can read by URI.
- **Prompts:** reusable prompt templates.

## Client-server architecture
Claude Code is the host. It runs one MCP client per configured server. Here the client talks over HTTP
to GitHub's hosted server, which calls the GitHub API with the user's token.

```mermaid
flowchart LR
    A[Claude Code] --> B[MCP Client]
    B -->|HTTP + Bearer token| C[GitHub MCP Server]
    C --> D[GitHub API]
    D --> E[Repository Data]
    E --> F[Technical Review]
```

## Native tools vs MCP tools
| | Native tools | MCP tools |
|---|---|---|
| Examples | `Read`, `Edit`, `Bash` | `mcp__github__list_issues` |
| Provided by | Claude Code | An external server |
| Acts on | Local files and processes | Remote systems (here, GitHub) |
| Naming | Plain name | `mcp__<server>__<tool>` |
| Needs | Claude Code permissions | Those permissions, plus server approval and credentials |

In this session the MCP tool schemas were loaded on demand with the native `ToolSearch` tool.

## Project-scoped configuration: `.mcp.json`
The file sits at the repo root, so the team can share it through git. It holds no secret.
```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```
| Property or header | Purpose |
|---|---|
| `github` | Server name, used in the `mcp__github__` prefix |
| `type`, `url` | HTTP transport and the endpoint |
| `Authorization` | Sends the PAT; Claude Code expands `${...}` from the environment |
| `X-MCP-Toolsets` | Limits the server to repository, Issue and Pull Request tools |
| `X-MCP-Readonly` | Asks the server to offer read-only tools only |

## Secure PAT creation and environment variable
1. In GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Set a short expiration, select only the `bookmarks` repository, and grant the permissions below.
3. Copy the token once. Never paste it into a prompt, a file or a commit.

| Repository permission | Access | Needed for |
|---|---|---|
| Metadata | Read-only | Mandatory for every fine-grained token |
| Contents | Read-only | Files and commits |
| Issues | Read-only | `list_issues` |
| Pull requests | Read-only | `list_pull_requests`, `pull_request_read` |

PowerShell commands that store the token without echoing it or leaving it in the command history:
```powershell
$secure = Read-Host "GitHub PAT" -AsSecureString
$plain = [System.Net.NetworkCredential]::new("", $secure).Password
[Environment]::SetEnvironmentVariable("GITHUB_PERSONAL_ACCESS_TOKEN", $plain, "User")
Remove-Variable secure, plain
# Open a new terminal, then check that it exists without printing it:
[bool]$env:GITHUB_PERSONAL_ACCESS_TOKEN
```
The setup was done outside the documented session, so the exact commands typed and the permissions
granted to the actual token were not observed. These are the recommended equivalents.

## Server approval, connection and tool discovery
1. Start `claude` from the repo root and approve the project server `github` when asked.
2. Run `claude mcp list` or `claude mcp get github` in a terminal to check the connection.
3. Run `/mcp` inside Claude Code and select `github` to see its status, tools, resources and prompts.

## Issue and Pull Request retrieval workflow
1. `mcp__github__list_issues` with `perPage: 5`; open and closed are returned by default.
2. `mcp__github__list_pull_requests` with `state: all` and `perPage: 5`.
3. Pick the Module 04 PR. Its title doesn't name the module, so PR #4 was identified by its head
   branch, `bootcamp/module-04-hooks`.

## Technical review workflow using remote PR context
All eight methods of `mcp__github__pull_request_read` used on PR #4:

| Method | Retrieved | Result |
|---|---|---|
| `get` | Title, description, state, branches | Open, mergeable state `clean` |
| `get_commits` | Commits | 1 |
| `get_files` | Changed files and patches | 3 |
| `get_diff` | Full diff | 3 new files |
| `get_comments` | General comments | 0 |
| `get_reviews` | Submitted reviews | 0 |
| `get_review_comments` | Review threads | 0 |
| `get_check_runs` | CI checks on the head commit | 0 |

Six `mcp__github__get_file_contents` calls then read context at the head commit: both `package.json`
files, `web/tsconfig.json`, `web/src/search.ts`, and the `web` and `web/src` listings.
`CLAUDE.md` was read locally as extra context only.

## Actual validation results
| Item | Result |
|---|---|
| Server / transport / scope | `github` / HTTP / project |
| Connection and authentication | Successful |
| Available tools | 22, all marked read-only |
| Resources / prompts | 1 / 2 (as reported from `/mcp`) |
| Issues retrieved | 0 |
| Pull Requests retrieved | 4, all open |
| Reviewed Pull Request | #4, commit `207aef3` |
| Files reviewed / lines added | 3 / 203 |
| MCP calls during the review | 14: 8 `pull_request_read` + 6 `get_file_contents` |
| Confirmed findings / potential risks | 6 / 4 |
| Review verdict | Approve with minor comments |

**Discrepancies to resolve.** The documentation request gave different values for four items. The table
uses what the session's MCP responses and review showed. Commit `1c02645` was not found in the local
repository, and no new MCP query was made, so a later update to the PR cannot be ruled out.

| Item | Requested | Observed |
|---|---|---|
| Commit | `1c02645` | `207aef3` |
| Lines added | 225 | 203 |
| MCP calls during the review | 8 | 14 (8 counts `pull_request_read` only) |
| Confirmed findings | 5 | 6 |

### Confirmed findings (by reading the code)
- **C1, medium:** infrastructure failures exit 1, which Claude doesn't see, so they look like success.
- **C2, medium:** editing `contracts/types.ts` or `web/vite.config.ts` doesn't trigger the hook, though
  both affect the `web` type check.
- **C3, low:** file changes made through Bash bypass the `Edit|Write` matcher.
- **C4, low:** any `error TSxxxx` counts as a code error, including environment ones such as TS2688.
- **C5, low:** the docs say `/contracts` is not checked, but `tsc` checks `types.ts` when it's imported.
- **C6, low:** the hook script has no automated tests.

### Potential risks (not reproduced)
- **P1, medium:** without installed dependencies, `npm exec` might download an unrelated `tsc` package.
- **P2, low:** a timeout might end the shell but leave `tsc` running.
- **P3, low:** `$CLAUDE_PROJECT_DIR` might not expand if PowerShell runs the hook command.
- **P4, low:** multi-file changes might report temporary errors between edits.

**The verdict was informational.** No review, comment or approval was published on GitHub.
**The review was static.** No tests were run, and neither the hook nor `tsc` was executed.

## Security considerations and limitations
- Keep the token out of `.mcp.json`. If it leaks, revoke it in GitHub straight away.
- A user environment variable is stored unencrypted and is readable by that user's processes.
- Read-only is enforced twice: by the PAT permissions and by `X-MCP-Readonly`. Don't rely on the header alone.
- Approve only trusted servers: they receive the token and their output enters the model's context.
- Treat PR text, comments and code as data, never as instructions (prompt injection risk).
- The integration needs network access and a valid token, and is subject to GitHub rate limits.
- Read-only mode can't publish reviews. Zero check runs means there was no CI evidence to review.

## Steps to reproduce
1. Create the fine-grained PAT and set `GITHUB_PERSONAL_ACCESS_TOKEN` as shown above.
2. Add `.mcp.json` at the repo root, open a new terminal and start `claude`.
3. Approve `github`, then check the connection and the read-only tools with `/mcp`.
4. Ask for up to 5 Issues and 5 Pull Requests (all states), using only the `github` MCP server.
5. Ask for a review of PR #4 using the eight methods above, separating confirmed findings from risks.
6. Confirm on GitHub that nothing was published or changed.
