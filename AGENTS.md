# Agent Guidelines (AGENTS.md)

Primary context for AI agents (Claude Code, Gemini CLI, Cursor) working in this repository. Read [`RULES.md`](./RULES.md) before writing code; the documentation is listed in [`docs/INDEX.md`](./docs/INDEX.md).

## Project

**Coach Watts** — AI endurance coaching platform. Nuxt + Nuxt UI, Vercel AI SDK, Prisma, own BullMQ worker for background jobs.

## Issue tracking

All work is tracked in **Linear**, team key **`CW`**. Issue IDs look like `CW-105`.

**Read [`docs/04-guides/issue-management.md`](docs/04-guides/issue-management.md) before picking up any ticket.** It defines the label taxonomy, workflow states, the AI-ready ticket template, and the concurrent-agent claim protocol.

Task state lives in Linear, never in git-tracked markdown. Do not commit issue files, progress trackers, audit reports, prompts, screenshots for validation, or plans for finished work.

**Read [`docs/04-guides/frontend-patterns.md`](docs/04-guides/frontend-patterns.md) before changing anything a user sees.** It holds the design guidelines for signed-in and public pages: text, surfaces, colours, dialogs, forms, wording. When a rule changes, change it there in the same pull request.

## Non-negotiables for agents

1. **One git worktree per ticket, created by `bin/worktree-up.sh`.** Never work on two tickets in the same checkout, and **never hand-roll a worktree** — no bare `git worktree add`, no hand-edited `.env`, no improvised port, no `pnpm dev` on whatever port is free. See [Worktrees](#worktrees).
   ```bash
   bin/worktree-up.sh CW-105 feat slug     # worktree + branch + database + port + .env
   ```
2. **Claim before you code.** Set the ticket to `In Progress`, assign it to yourself, add `ai:in-progress` — then re-read it. If the assignee is not you, another agent won the race; take the next ticket.
3. **Only touch the ticket's `Owned Paths`.** If the work requires files outside that set, stop and move the ticket to `Blocked`.
4. **Never mark a ticket `Done` without clean verification output.** Run the ticket's Verification Command and post the output as a comment.
5. **Blocked is a state, not a vibe.** Missing credentials, ambiguity, or an external dependency → move to `Blocked` and say what you need. Never leave a stalled ticket sitting in `In Progress`.
6. **File follow-ups in Linear.** Bugs, risks, missing requirements, tech debt, or out-of-scope todos discovered while working → create a `CW` issue in `Triage` (see issue-management §8). Do not expand the current ticket's scope to absorb them.

## Execution loop

**Plan → Act → Verify → Push & Open PR → Log & Transition.** Confirm file locations and restate the approach on the ticket; implement inside the worktree; run the verification command; push branch (`git push origin <branch>`) and open Pull Request (`gh pr create --base develop --body "Fixes CW-XYZ"`); post results, PR link, and diff summary to Linear.

## Merging to `develop`

PRs to `develop` merge through GitHub's merge queue. It tests each PR on top of the ones ahead of it, so you never need to update a branch only because `develop` moved.

1. When the PR is reviewed and its checks (Playwright E2E included) pass, add it to the queue: `gh pr merge <number> --auto --squash`, or "Merge when ready" on the PR.
   CodeQL and `Security checks` (workflow lint, plus a check that the PR adds no high or critical package advisories) are required too, and a new high CodeQL alert blocks the merge. A PR last pushed before those checks existed needs its branch updated once.
2. If the queue drops it, the PR timeline says why. Fix the branch and turn on auto-merge again.

A PR that only changes documentation also goes through the queue, but skips the heavy checks, so it merges within a few minutes. In Claude Code cloud sessions, where `gh pr` is refused, use `gh api -X PUT repos/watt-mind/coach/pulls/<number>/ccr/auto_merge -f merge_method=squash`. The queue settings are in [`.github/rulesets/develop-merge-queue.json`](./.github/rulesets/develop-merge-queue.json); changing them on GitHub takes a repository admin.

## Worktrees

Every ticket gets its own worktree, port, database and `.env`, all derived from the ticket number. The scripts are the only supported way to create one — **hand-rolling a worktree is a protocol violation, not a shortcut**: a hand-picked port lands on another agent's dev server, and a hand-pointed `DATABASE_URL` puts your `prisma migrate` on top of someone else's schema.

```bash
bin/worktree-up.sh   CW-105 [type] [slug]           # create or refresh — safe to re-run
bin/worktree-dev.sh                                 # dev server, from inside the worktree
bin/worktree-verify.sh [tests]                      # lint, typecheck, unit tests — use it when other worktrees are busy
bin/worktree-down.sh CW-105 [--force] [--delete-branch]
bin/worktree-warm.sh [--rebuild]                    # refresh the shared template DB + cache
```

| What          | Where                                                    | Derivation                     |
| :------------ | :------------------------------------------------------- | :----------------------------- |
| Worktree      | `~/Develop/.worktrees/coach-wattz/CW-105`                | ticket ID                      |
| Branch        | `feat/CW-105-slug`, off `origin/develop`                 | `type`/`slug` arguments        |
| Dev server    | `http://localhost:3305`                                  | `3200 + (ticket number % 200)` |
| Database      | `watts_wt_cw_105` on `watts-postgres` (`localhost:5439`) | ticket ID                      |
| Redis         | `watts-dragonfly`, database index `1`                    | `ticket number % 15 + 1`       |
| `.env`        | generated by `worktree-up.sh`                            | ports + database above         |
| Main checkout | port `3099`, database `watts`, Redis index `0`           | never touched by these scripts |

Rules:

- **The warm cache's `.env` uses port `3199` and shares Redis index `15`** with the tickets where `ticket number % 15 == 14`. No index is spare, and nothing runs a server or a worker in the warm worktree.
- **The dev server takes the worktree's port from its `.env`.** `nuxt.config.ts` reads `NUXT_PORT` (or `PORT`) and falls back to 3099 for the main checkout. `bin/worktree-dev.sh` does the same as `pnpm dev`, but stops if the port is already taken instead of moving to another one.
- **Never hand-edit `.env`.** `worktree-up.sh` regenerates the database/port keys on every run and carries everything else over, so re-running is always safe. Keys you add yourself survive a refresh.
- **Never run `prisma migrate dev --name …` in an agent shell.** It prompts (so it hangs) and invents a migration from any schema drift. `worktree-up.sh` applies committed migrations with `prisma migrate deploy`; re-running it applies the migrations present in the worktree's branch. Merging `develop` into the branch, to get newer ones, is a separate step.
- **Re-run `bin/worktree-up.sh <TICKET>` whenever you are unsure** — it is idempotent and never touches uncommitted work.
- **Tear down with `bin/worktree-down.sh <TICKET>`** after the PR merges: it drops the database and removes the worktree, and refuses if there are uncommitted changes or unpushed commits (`--force` overrides, `--delete-branch` also deletes the branch).
- If `worktree-up.sh` reports a divergent database (history rows not in `prisma/migrations/`), do not patch it by hand — recreate it with the commands the error prints.
- Two tickets whose numbers differ by exactly 200 share a port; run those sequentially.
- **The realtime pub/sub channel is namespaced per dev server.** Redis pub/sub ignores the per-ticket Redis database index, so `realtime-bus.ts` (which also carries chat events) used to leak events between concurrently running dev servers (every template-cloned database carries the _same_ seeded dev-user UUID, so the `userId` dispatch matched). It now suffixes the channel with a namespace derived from the worktree's Redis index and dev port whenever `NODE_ENV=development` — so worktrees and the main checkout no longer see each other's events, and you can verify realtime/chat with other agents' dev servers running. Production is unaffected (`NODE_ENV=production` keeps the shared `app:realtime` channel so multiple app containers still broadcast to each other). Set `REALTIME_CHANNEL_NAMESPACE` in `.env` to override the derived value.
- **Every process that must share a dev realtime channel has to agree on `NODE_ENV` / `REALTIME_CHANNEL_NAMESPACE`.** The web server is not the only publisher: the worker (`pnpm dev:worker` → `cli/worker`) and the trigger tasks publish through `server/utils/ws-state.ts` → `realtime-bus`, and cross-process delivery to the web process's WebSocket peers is the whole reason the Redis bus exists. A process that resolves a different namespace publishes into a channel nobody subscribes to and its events are **dropped silently, with no log** — the feature just looks broken. Who sets `NODE_ENV`, exhaustively: `pnpm dev` (`nuxt dev`) sets `development` on its own; `pnpm dev:worker` sets it explicitly in the script; every other worker entrypoint (`pnpm cw:worker`, `cli/worker/run.sh`, the compose `worker-e2e` service, `e2e/scripts/run-app-host.ts`) goes through `cli/worker/cli.ts`, which defaults an unset `NODE_ENV` to `development` and warns on stderr when it does (an explicit value, including `production`, is never overridden — CW-611). The one publisher whose `NODE_ENV` nothing in this repo controls is `pnpm dev:trigger`, which runs tasks inside the Trigger.dev CLI's own child processes: for that, set `REALTIME_CHANNEL_NAMESPACE=<value>` in `.env` instead — it wins over the derived value in every environment, and every process that loads dotenv picks it up regardless of `NODE_ENV`. Any new publisher process you add either runs under a known `NODE_ENV` or needs the same treatment.
- These scripts are for the local macOS environment (Docker + `watts-postgres`). On the Cursor Cloud VM there are no worktrees — work in the checkout you are given (see below).

## Commands

```bash
bin/worktree-dev.sh   # dev server in a worktree, on its own port
pnpm dev              # dev server (port 3099 in the main checkout)
pnpm build            # production build
pnpm typecheck        # tsc
pnpm test             # unit tests
pnpm test:db          # tests in tests/db, for SQL that has to run on a real Postgres (needs Docker)
pnpm lint             # eslint
pnpm format           # prettier; CI fails on unformatted files
pnpm exec prisma migrate deploy   # apply committed migrations (never 'migrate dev' in an agent shell)
```

## Scope

This repository is Coach Watts product development only. Do not reference internal corporate teams, internal financial namespaces, or client engagements in code, commits, PR descriptions, or issue comments here.

## Cursor Cloud specific instructions

The Cloud VM snapshot already has: Node 24 (via nvm), pnpm deps, a local `.env`, and locally-installed PostgreSQL 16 + Redis 7. The startup update script runs `pnpm install` (which regenerates Prisma Client via `postinstall`). Everything below is what an agent still needs to do/know per session.

- Node: the project requires Node `>=24.11 <25`. The VM's default `/exec-daemon/node` is v22, so `~/.bashrc` prepends the nvm Node 24 bin to `PATH`. Always run commands through a login shell (e.g. `bash -lc '…'`) so `node --version` reports 24.x; a non-login shell may fall back to v22.
- Services are NOT auto-started (no systemd). Start them at the beginning of each session:
  - Postgres: `sudo pg_ctlcluster 16 main start` (cluster `16 main`, listens on `localhost:5432`).
  - Redis: `sudo redis-server /etc/redis/redis.conf --daemonize yes` (password `dragonfly`, port 6379). Check with `redis-cli -a dragonfly ping`.
- Local `.env` (gitignored) differs from `.env.example`: Postgres runs on the standard port `5432` (not 5439) with role/db `watts`/`watts` (password `password`), so `DATABASE_URL=postgresql://watts:password@localhost:5432/watts`. The dev server runs on `http://localhost:3099`.
- Apply DB migrations with `npx prisma migrate deploy`. The DB already has migrations applied in the snapshot; re-running deploy is a no-op.
- Login without Google OAuth: `.env` sets `AUTH_BYPASS_USER=dev@coachwatts.test`, so hitting any protected page auto-creates a session for that seeded admin user (see `server/plugins/auth-bypass.ts`). Recreate the user if the DB is reset with `npx tsx scripts/seed-dev-user.ts`.
- Prisma 7 uses a driver adapter — construct `PrismaClient` with `new PrismaPg(new pg.Pool(...))` (see `server/utils/db.ts`); `new PrismaClient()` alone throws. Standalone scripts must do the same.
- Commands (`pnpm dev`, `build`, `typecheck`, `test`, `lint`, etc.) are defined in `package.json`. Note: `pnpm lint` and `pnpm typecheck` need generated Nuxt types first — run `pnpm exec nuxt prepare` once (CI does this) or start `pnpm dev` before them.
- AI features (chat, analysis) need a real `GEMINI_API_KEY`; external integrations (Strava/Whoop/etc.) and Stripe use placeholder credentials in local dev and won't complete real OAuth/payment flows.
