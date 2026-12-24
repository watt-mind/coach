# Coding Rules

Rules that lint, types and tests do not check. [AGENTS.md](./AGENTS.md) covers the workflow, worktrees and commands; the guides are in [docs/INDEX.md](./docs/INDEX.md).

## Database

- Never run `prisma db push` or `prisma migrate reset`. They break the migration history or destroy data.
- Commit every change to `prisma/schema.prisma` together with its migration in `prisma/migrations/`.
- In an agent shell, do not run `prisma migrate dev`: it prompts. Write the SQL with `prisma migrate diff`, add it as a migration folder, and apply it with `prisma migrate deploy`.
- Releases run old and new code side by side. A migration must work with the version that is still live, see [Deployment](./docs/04-guides/deployment.md).

## Server

- Go through `server/utils/repositories/` for models that have a repository. They check ownership and leave out duplicates.
- Start background work with `dispatchTask()` and `concurrencyKey: userId`, see [Background Jobs](./docs/01-architecture/background-jobs.md).
- Use `ofetch` for external URLs. Nuxt's `$fetch` infers types from internal routes only.
- New API routes get OpenAPI metadata with `defineRouteMeta`.
- Prefer a `cw:cli` command over a one-off script in `scripts/`. Update the [CLI Reference](./docs/04-guides/cli-reference.md) with it.

## Dates

- `DateTime` columns hold UTC. `@db.Date` columns hold UTC midnight of the user's local day.
- When importing from a provider, store its UTC timestamp (Strava `start_date`, not `start_date_local`) and match duplicates on UTC.
- Query "today" in the user's timezone with the helpers in `server/utils/date.ts`, see [Timezone Handling](./docs/04-guides/timezone-handling.md).

## Frontend

- Follow [Frontend Patterns](./docs/04-guides/frontend-patterns.md) for text styles, cards, colours and modals.
- `UModal` and `USlideover` open with `v-model:open`. Avoid a `UCard` inside them; the double padding wastes space on phones.
- Pages that can be shared publicly load their data with a top-level `await useFetch`, so crawlers see the metadata.
- Every visible text goes through the translations, see [Localization](./docs/04-guides/localization.md).

## Chat and AI

- Read [Chat Development](./docs/04-guides/chat-development.md) before changing chat. The AI SDK documentation for the installed version is in `node_modules/ai/docs/`.
- When an AI schema or operation changes, update its fixture in `tests/fixtures/llm-mocks/`.
