# Bookmarks app

## Stack
- TypeScript everywhere. npm workspaces: `server`, `web` (root package.json).
- server: Express 4 + better-sqlite3 + zod. Entry `server/src/index.ts`; env `PORT`, `DB_PATH` (default `data.db`).
- web: React 18 + Vite 5. Dev proxy `/bookmarks`, `/health` → :3001 (web/vite.config.ts).
- Tests: Vitest (unit/integration, `*.test.ts` next to source; supertest on server),
  Playwright E2E in /tests/e2e.

## Layout
- /specs feature specs (PM-owned)
- /contracts openapi.yaml + types.ts (architect-owned; kept in sync by hand)
- /tasks task briefs, one per task (format: tasks/TEMPLATE.md)
- /server backend · /web frontend · /tests cross-cutting tests

## Commands
- `npm run dev` · `npm test` · `npm run test:server` · `npm run test:web`
- `npm run test:e2e` (first time: `npm run e2e:install`)
- No lint/typecheck script; `npm run build -w web` runs `tsc`.

## Rules
1. Run the relevant tests before saying a task is done. Paste the result.
2. Never change files in /contracts unless you are the architect.
3. If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
4. Small commits with clear messages; never commit failing tests.

## Read on demand (don't preload)
- API behaviour, versions, breaking changes → contracts/openapi.yaml
- Shared types → contracts/types.ts
- Feature ACs → specs/<feature>.md
- Task format → tasks/TEMPLATE.md · UI decisions → tasks/ui-decisions.md
- DB schema & in-place migrations → server/src/db.ts
- E2E ports (3001/3002/5173), fixtures, reports → tests/e2e/playwright.config.ts
- Agent roles & pipeline → .claude/agents/*.md
