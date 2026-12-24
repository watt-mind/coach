# System Overview

Coach Watts collects training, recovery and nutrition data from other platforms, stores it in one model and uses Google Gemini to analyse it, plan training and answer questions in chat.

## Stack

| Part            | Technology                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------- |
| Web app and API | Nuxt with Nitro API routes, Nuxt UI                                                           |
| Database        | PostgreSQL through Prisma. The models are in `prisma/schema.prisma`                           |
| Sign-in         | NuxtAuth, with several providers; sessions go through `server/utils/session.ts`               |
| Background jobs | Own worker on BullMQ and Redis or DragonflyDB, see [Background Jobs](./background-jobs.md)    |
| Live updates    | WebSocket and Redis pub/sub, see [Realtime Message Bus](./realtime-message-bus.md)            |
| AI              | Google Gemini through the Vercel AI SDK, see [Chat Overview](../02-features/chat/overview.md) |
| Releases        | Two copies behind Traefik, switched per release, see [Deployment](../04-guides/deployment.md) |

## Where things are

| Folder            | Content                                              |
| ----------------- | ---------------------------------------------------- |
| `app/`            | Pages, components, composables, stores, translations |
| `server/api/`     | API routes and webhooks                              |
| `server/utils/`   | Services, repositories, AI tools, integrations       |
| `trigger/`        | Background tasks                                     |
| `cli/`            | `cw:cli` and the worker                              |
| `prisma/`         | Schema and migrations                                |
| `shared/`         | Code used by the browser and the server              |
| `tests/`, `e2e/`  | Unit tests and Playwright tests                      |
| `scripts/deploy/` | Release, rollback and smoke test                     |

## Data flow

1. The user connects a provider. Its tokens are stored in `Integration`.
2. A webhook, a schedule or a manual sync adds a job. The job fetches the data, normalises it and upserts it into `Workout`, `Wellness` or `Nutrition`.
3. Duplicate workouts from several providers are linked, see [Workout Deduplication](../02-features/data-management/workout-deduplication.md).
4. Analysis jobs write scores and reports, and the browser gets the update over the WebSocket.

## Data access

Repositories in `server/utils/repositories/` handle ownership checks and leave out duplicates.

- **Avoid:** Direct `prisma.model.find...` calls in API handlers for complex models.
- **Prefer:** `repository.getForUser(...)` or similar encapsulated methods.

## Nutrition domain module

The system features a centralized **Nutrition Domain Module** (`server/utils/nutrition-domain/`) that acts as the single source of truth for all metabolic calculations.

- **Real-Time Simulation**: Computes energy timelines, glycogen depletion, and absorption curves on-demand.
- **Deterministic Logic**: Ensures that the Dashboard, Nutrition Detail, and AI Chat tools all see identical values for the same user context.
- **Zero App Dependency**: The domain logic is strictly server-side, preventing "logic leak" into the frontend or background jobs.

## Garmin Push-First Policy (CW-90)

Garmin's partner guidance prefers Ping/Push-driven delivery over ad-hoc
polling. Coach Watts follows that guidance:

- **Push is the primary, routine channel.** `server/api/webhooks/garmin.post.ts`
  receives Garmin's Push notifications continuously and is the mechanism
  that keeps daily/wellness/activity data current. No manual action is
  required for this path.
- **Ad-hoc pull (`trigger/ingest-garmin.ts`, driven by the Sync UI via
  `server/api/integrations/sync.post.ts`) is recovery-only.** It exists to
  catch up after a missed or delayed Push notification (e.g. a brief Garmin
  or Coach Watts outage), not as a primary or routine sync mechanism.
  Two bounds enforce that role in code, applied at both the HTTP endpoint
  (for immediate user feedback) and the `ingest-garmin` task itself
  (defense-in-depth, since the batch "Sync All" path reaches the task
  without going through the per-provider endpoint check):
  - **Cooldown:** an ad-hoc pull is rejected/skipped if the integration's
    `lastSyncAt` is less than 15 minutes old — a pull fired again moments
    after the last successful one isn't recovering from anything.
  - **Bounded window:** the lookback window is capped at 3 days
    regardless of any caller-supplied `days` override, so ad-hoc pull can
    never become a de facto historical backfill. (Garmin's own Pull API is
    itself limited to a 24h window per request; a few days of lookback is
    enough headroom to recover from a short outage without drifting toward
    routine polling.)
