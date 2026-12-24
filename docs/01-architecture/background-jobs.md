# Background Jobs

Syncs, AI analysis, reports, plan generation and emails run in the app's own worker (`cli/worker`), on BullMQ with Redis or DragonflyDB. Interactive chat is the exception: it runs in the web process (see [Chat Overview](../02-features/chat/overview.md)).

The project used to run these jobs on Trigger.dev. The tasks still live in `trigger/` and are declared with the Trigger.dev SDK, but the worker executes them.

## How a job runs

1. Code calls `dispatchTask(taskId, payload, options)` from `server/utils/task-dispatcher.ts`. Never call `tasks.trigger()` from the SDK: it bypasses our queue.
2. `getTaskDriver()` picks the backend from `TASK_QUEUE_DRIVER`: `redis`, `inline` or `trigger`. Without it, a set `TRIGGER_SECRET_KEY` selects `trigger`, otherwise `redis`. Set `TASK_QUEUE_DRIVER=redis` if your `.env` still has a Trigger.dev key.
3. The worker takes the job from `mainTaskQueue` and runs the handler that `cli/worker/task-handler-loader.ts` registered for the task id.
4. Status changes go to the browser over the [realtime bus](./realtime-message-bus.md). The UI side is in [Background Task Monitoring](../04-guides/background-task-monitoring.md).

Start a worker locally with `pnpm dev:worker`.

## Queues and limits

`trigger/queues.ts` defines the logical queues and their limits. With `concurrencyKey: userId` the limit applies per user; without it, the limit is shared by everyone.

- Pass `concurrencyKey: userId` for every job that belongs to a user, so one user cannot block the others.
- Do not pass it for queues that protect a provider's or the app's global limit (`withings-ingestion`, `email-queue`).
- `CW_WORKER_QUEUE_TASK_CONCURRENCY` sets how many jobs one worker runs at once.
- A job over its limit goes back to Redis as delayed and asks again after some seconds, so it holds no worker slot. Newer jobs of the same user can overtake it.
- Pass an `idempotencyKey` (the entity id) for analysis jobs that can be requested twice.
- Tag jobs with `user:{userId}`; `server/utils/trigger-run-tags.ts` has helpers.

Webhooks, streams and pings have their own BullMQ queues in `server/utils/queue.ts`.

## Adding a task

1. Create the task in `trigger/`, with one of the queues above.
2. Register its import in `cli/worker/task-handler-loader.ts`.
3. Add its id, limits, retries and schedule to `server/utils/task-manifest.json`. `tests/unit/server/utils/task-handler-loader.test.ts` checks the two against each other. It also holds the number of tasks and the list of cron schedules, so update those too.
