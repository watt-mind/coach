# Coach Watts CLI Reference

The Coach Watts project provides two primary CLI tools for development, debugging, and operational tasks: `cw:cli` for general administration and `cw:worker` for background process management.

## Philosophy

- **Centralization**: All utility scripts are integrated into the CLI to prevent "script sprawl."
- **Consistency**: The CLI uses the same environment variables, database connections, and utilities as the main application.
- **Discoverability**: Commands are self-documenting via `--help`.
- **Production Safety**: Destructive or production-facing commands typically require an explicit `--prod` flag.

---

## 🚀 `cw:cli` - General Administration

The `cw:cli` command is the main entry point for most administrative and debugging tasks.

### Basic Usage

```bash
pnpm cw:cli <command> [subcommand] [options]
```

### Core Command Groups

#### Partner campaigns (`partners`)

Manage time-limited partner promotional access and attached public events.

- `create [--event-slug ...] [--prod --confirm-prod] [--dry-run]`: Create a campaign.
- `list [--prod]`: List campaigns with aggregate redemption counts.
- `show <slug> [--prod]`: Inspect one campaign, events, and public URLs.
- `attach-event <campaign> <event> [--primary] [--prod --confirm-prod]`
- `detach-event <campaign> <event> [--prod --confirm-prod]`
- `disable <slug> [--prod --confirm-prod]`: Stop new redemptions.
- `update-capacity <slug> [--max-redemptions N] [--enable] [--prod --confirm-prod]`
- `user-grant <email-or-id> [--prod]`: Inspect a user's promotional grant for support.

#### Public events (`events`)

Canonical organizer event catalog (not athlete-owned Events).

- `create --slug ... --title ... --organizer-name ... --date YYYY-MM-DD [--published] [--upsert] [--prod --confirm-prod] [--dry-run]`
- `show|list|update|publish|unpublish`

Production writes require both `--prod` and `--confirm-prod`. See [partner-campaigns.md](./partner-campaigns.md).

#### 1. Database (`db`)

Manage database operations, backups, and schema diagnostics.

- `backup [--format <format>] [--output <dir>]` creates a PostgreSQL dump. Choose `plain`, `custom` (default), `directory`, or `tar`.
- `clean-fit [--dry-run] [--prod]` deletes orphaned FIT files. Use `--dry-run` to list them first.
- `compare`: Check for schema drift between development and production.
- `migrate-zones [--recompute-zones] [--dry-run]` migrates heart rate and power zones. Recomputing zones affects only default profiles.
- `seed`: Seed the database with initial or test data.
- `sql`: Execute raw SQL queries directly from the CLI.
- `workout`: Database operations specifically for workout data maintenance.

#### 2. Users (`users`)

Manage user accounts, statistics, and quotas.

- `search <query> [--prod]`: Search for users by email, name, or ID.
- `stats`: View registration and activity statistics.
- `admins`: Manage administrative user status.
- `contributor add <email> [--prod]`: Grant lifetime Pro access (`subscriptionStatus: CONTRIBUTOR`). Stripe sync skips these users.
- `contributor remove <email> [--prod]`: Revoke lifetime access and downgrade to Free.
- `location`: Manage user countries based on last login IP.
- `quota`: View or manage user AI/API usage quotas.
- `reset-quota`: Reset usage quotas for specific users.
- `analyze [--fix] [--prod]` reports automatic analysis settings. Use `--fix` to disable automatic analysis for accounts without effective access.
- `trials backfill [--days <n>] [--apply] [--prod]` previews trial periods measured from account creation. Use `--apply` to save them.
- `data export <identifier> [--output <file>] [--prod]` exports the account to a JSON file.
- `data api-pull [--output <file>] [--host <url>] [--key <key>]` downloads the export using the `X-API-Key` header. Both export commands treat `--output` as a file path and create missing parent directories.
- `data import <path>` imports an export as a new user. `--clear` replaces the data of the account that has the same email.
- `data transfer`: Selectively copy a user's data from one instance's database onto an existing user in another (prod → testing). See [Data Management](./data-management.md#developer-workflow-prod-to-testing-transfer).

#### 2b. Subscriptions (`subscriptions`)

Audit and reconcile Stripe subscription state.

- `list [--prod]`: List users with subscription data.
- `sync [--prod] [--fix] [--email <email>]`: Compare DB subscription fields against Stripe. Users with `CONTRIBUTOR` status are skipped. Use `--fix` to apply Stripe state to the database.

> **Warning:** Do not use `debug subscription set ... ACTIVE` for complimentary or lifetime access — Stripe webhooks and sync will overwrite it. Use `users contributor add` or the admin user page instead.

#### 3. Background jobs (`trigger`)

Monitor and manually trigger background tasks.

- `list [--limit <n>] [--status <status>] [--prod]`: List recent background job runs.
- `get <runId> [--prod]`: View detailed status and logs for a specific run.
- `checkin <email> [--prod]`: Manually trigger the daily check-in generation for a user.
- `workout`: Trigger workout-related analysis tasks.

#### 4. Backfill & Data Integrity (`backfill`)

A large collection of specialized scripts for fixing data issues, migrating schemas, and performing bulk updates.

- `metrics`, `tss`, `kilojoules`: Recalculate training metrics.
- `planned-workouts [--limit <n>] [--dry-run] [--prod]` fills missing Intervals.icu plan fields and corrects invalid intensity. It preserves existing workout structures.
- `intervals-parsing [--id <id>] [--dry-run] [--prod]` reparses Intervals.icu events. Both plan repairs skip local edits and sync conflicts.
- `max-watts [--user <email>] [--limit <n>] [--dry-run] [--prod]` fills missing peaks from recorded peaks only. The limit applies after excluding manual edits and unusable values.
- `personal-bests [--user <email>] [--user-id <id>] [--apply] [--prod]` counts candidate efforts. Add `--apply` to save personal bests, including after restoring hidden workouts.
- `body-measurements [--user <email>] [--user-id <id>] [--apply] [--prod]` counts source records. Add `--apply` to save measurements.
- `thresholds [--dry-run] [--prod]` saves recommendations without sending notifications. A dry run also skips creating missing sport profiles.
- `fit-extras-meta [--all] [--dry-run] [--prod]` updates FIT metadata on the usable stream. Use `--all` to replace existing metadata.
- `wellness-scores [--user <email>] [--limit <n>] [--dry-run] [--prod]` recalculates Intervals.icu and Oura scores while preserving athlete edits.
- `wellness-oura [--user <email>] [--dry-run] [--prod]` repairs stored Oura data. Use `--hard [--days <n>]` to fetch and save fresh data (default 90 days). Hard mode rejects `--dry-run`.
- `workouts`, `profile`, `plan-indices` repair workout, profile and plan data.
- `hidden-duplicates [--user <email_or_id>] [--batch-size <n>] [--undo-file <path>] [--restore <path>] [--apply] [--prod]`: Show workouts again that are hidden as duplicates without a visible copy. Lists the changes unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run. Read `--help` before running it on production.
- `missing-loads [--user <email_or_id>] [--source <garmin|polar|whoop>] [--undo-file <path>] [--restore <path>] [--apply] [--prod]`: Calculate the training load of Garmin and Polar workouts that have none, or with `--source whoop` of WHOOP ones, then recalculate fitness and fatigue. Only counts them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `impossible-loads [--user <email_or_id>] [--intervals] [--min-load <n>] [--expect <n>] [--undo-file <path>] [--restore <path>] [--include-unfinished] [--apply] [--prod]`: Recalculate stored training loads that nobody can reach in that time, then fitness and fatigue. `--intervals` covers the loads that Intervals.icu sent, instead of all others. Only lists them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `repeated-uploads [--user <email_or_id>] [--expect <n>] [--undo-file <path>] [--restore <path>] [--apply] [--prod]`: Hide exact copies of workouts that were uploaded as a FIT file more than once, then recalculate fitness and fatigue. Only lists them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `fitness [--user <email_or_id>] [--undo-file <path>] [--restore <path>] [--apply] [--prod]`: Recalculate the fitness and fatigue of all workouts, after the other repairs of loads. Leaves accounts alone whose result nobody can reach. Only counts them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `sport-records [--user <email_or_id>] [--undo-file <path>] [--restore <path>] [--apply] [--prod]`: Move power and climbing records of other sports out of the cycling records, then work out the best ride for those. Only lists them unless `--apply` is given, which also saves an undo file; read `--help` before running it on production.
- `fit-sports [--user <email_or_id>] [--undo-file <path>] [--restore <path>] [--apply] [--prod]`: Give uploaded FIT files the sport names of the app, such as `Run` for `Running`. Only counts them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `done-sessions [--user <email_or_id>] [--expect <n>] [--undo-file <path>] [--restore <path>] [--include-unfinished] [--apply] [--prod]`: Mark planned sessions as done that have a visible activity but are stored as open. Only counts them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `garmin-work [--user <email_or_id>] [--expect <n>] [--undo-file <path>] [--restore <path>] [--include-unfinished] [--apply] [--prod]`: Clear the mechanical work of Garmin workouts that is really the energy burned. Only counts them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `impossible-values <climbs|heart-rates|stress|wellness-days|heights|work|polar-starts> [--user <email_or_id>] [--expect <n>] [--undo-file <path>] [--restore <path>] [--include-unfinished] [--apply] [--prod]`: Clear or correct stored values that cannot be right and that imports refuse by now. Only counts them unless `--apply` is given, which also saves an undo file; `--restore <file>` undoes that run.
- `chat-rooms`: Maintain or migrate chat room data.

#### 5. Nutrition & Metabolism (`nutrition`)

Deep debugging and analysis of nutrition data and metabolic calculations.

- `fix-dates [--user <email>] [--date YYYY-MM-DD] [--apply]` previews each meal, recorded time and proposed day in the account's current timezone. Check older meals for travel or timezone changes. Saving moves requires `--apply --user <exact-email>`. The date filters the source day.
- `debug-metabolic [email] [--date YYYY-MM-DD] [--recalculate] [--prod]` reads existing data by default. Only `--recalculate` repairs the chain.
- `replay-model [email] [--verbose] [--prod]` replays nutrition data without writes. Verbose output prints each user's daily rows once.
- `day-log`: View nutrition logs for a specific day.
- `metabolic`: Analyze BMR, TDEE, and carb targets.
- `fueling-workout`: Analyze fueling plans for specific workouts.
- `compare-fueling`: Compare planned vs. actual fueling.

#### 6. Debugging & Health (`debug`, `check`, `monitor`)

For both workout checks below, pass a workout ID or URL, or use `--id <id>`. A URL on `coachwatts.com` or its subdomains selects production automatically.

- `debug pb-check [url] [--id <id>] [--prod] [--apply]` previews personal best candidates. Only `--apply` saves them.
- `debug threshold-check [url] [--id <id>] [--prod] [--no-dry-run]` defaults to a read-only preview. Use `--no-dry-run` to allow recommendations and notifications.
- `debug env`: Verify environment variables (masked).
- `debug ping`: Test external URL connectivity.
- `debug workout-facts --id <uuid> [--json] [--prod]`: Compute the shared workout analysis facts payload used for workout-detail debugging.
- `check env`: Validates the local `.env` setup.
- `monitor [--prod]`: Checks the `/api/health` and background job status endpoints.

#### 7. Integrations (`oura`, `polar`, `oauth`, `garmin`)

- `oura`: Manage Oura integration settings and data sync.
- `polar`: Manage Polar integration settings and data sync.
- `oauth`: Manage OAuth 2.0 Provider and client registrations.
- `debug garmin-test <userEmailOrId> [--prod]`: Run comprehensive Garmin OAuth PKCE, Token Refresh, Health API, and Push Ingestion diagnostic test suite.
- `debug garmin-ingest <userEmailOrId> [--prod] [--days N] [--backfill]`: Test direct pull data sync or trigger Garmin Health API backfill for a user.
- `debug webhook garmin [--prod] [--external-user <id>] [--type activities|dailies|sleeps|hrv]`: Send simulated Garmin push webhook events.
- `debug garmin-training-inspect <userEmailOrId> [--prod]`: Inspect stored Garmin workouts, streams, and raw FIT files.

#### 8. Translations (`translations`)

Check the translation files in `app/i18n/`. They are the only source of translations; no account or key is needed.

- `check`: Verifies that all `useTranslate('ns')` namespaces are registered in `app/plugins/tolgee.ts`.
- `list-missing [--glob <pattern>] [--namespace <ns>]`: Lists keys used in code that are missing from `app/i18n/en/`.
- `untranslated [--lang <codes>] [--namespace <ns>]`: Lists English keys that other languages have no text for. `--lang` accepts comma-separated codes (e.g. `de,fr`).
- `status`: Shows which namespaces have JSON files in each language.

---

## 🛠️ `cw:worker` - Webhook Worker

The worker CLI manages the background process that listens to incoming webhooks (e.g., from Strava, Intervals.icu, Oura).

### Commands

- `start`: Starts the webhook listener process.
- `status`: Displays the current state of the processing queues (pending, active, completed jobs).
- `ping [--count <n>] [--concurrency <c>]`: Adds test jobs to the queue to verify the worker is active.

### Turning off a scheduled job

Add `CW_DISABLED_SCHEDULES` to the environment of the **worker** service in the stack file and deploy. It takes a comma-separated list of ids from `server/utils/task-manifest.json`. The worker then logs `Schedule <id> is off`. A run that is already queued, and work it has already started, still finishes.

### Local development

Use `pnpm dev:worker` rather than `pnpm cw:worker start` while developing — it is the same
entrypoint with file watching and an explicit `NODE_ENV=development`.

`cw:worker` still works: `cli/worker/cli.ts` defaults `NODE_ENV` to `development` when it is
unset and warns on stderr when it does. That default exists because the realtime and chat
Redis pub/sub channels are namespaced per instance only when `NODE_ENV=development` — a
worker with an unset `NODE_ENV` would publish to the shared `app:realtime` channel while the
dev server listens on the namespaced one, and every event would be dropped silently with no
log. An explicit `NODE_ENV` is never overridden, so deployed workers (`NODE_ENV=production`
via the `Dockerfile` / compose files) are unaffected. Set `REALTIME_CHANNEL_NAMESPACE` in
`.env` to pin the namespace regardless of `NODE_ENV`.

---

## 🛠️ Extending the CLI

To add a new command group:

1.  Create a new directory in `cli/`.
2.  Add an `index.ts` to export a `commander` `Command`.
3.  Register the group in `cli/index.ts`.

### Example Structure

```
cli/
├── my-group/
│   ├── index.ts      # Define 'my-group' command
│   ├── sub-task.ts   # Define 'my-group sub-task'
└── index.ts          # Register my-group
```

## Best Practices

1. **Always verify with `--help`**: Commands evolve quickly.
2. **Use `--prod` with caution**: Most commands that can modify data will default to development unless `--prod` is passed.
3. **Piping**: CLI output is designed to be greppable.
4. **Maintenance**: **IMPORTANT**: Maintain this document whenever updating the CLI or discovering issues/new commands. It is referenced in `RULES.md`.
