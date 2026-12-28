# Deployment Guide

## Environment Configuration

### Critical: Authentication Callback URLs

The application uses OAuth authentication which requires proper callback URL configuration. **Failure to configure these correctly will redirect users to localhost even in production.**

### Step 1: Update Environment Variables

In your production environment, you MUST set the following environment variables:

```bash
# Replace with your actual production domain
NUXT_AUTH_ORIGIN="https://your-domain.com/api/auth"
NUXT_PUBLIC_SITE_URL="https://your-domain.com"
```

**DO NOT** use `localhost` URLs in production.

### Step 2: Configure OAuth Provider Callback URLs

#### Google OAuth Console

1. Go to [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Select your OAuth 2.0 Client ID
3. Add your production URLs to **Authorized redirect URIs**:
   ```
   https://your-domain.com/api/auth/callback/google
   ```
4. Also add to **Authorized JavaScript origins**:
   ```
   https://your-domain.com
   ```

#### Strava OAuth

If using Strava integration, update the Authorization Callback Domain in [Strava API Settings](https://www.strava.com/settings/api):

```
https://your-domain.com/api/integrations/strava/callback
```

#### WHOOP OAuth

If using WHOOP integration, update the callback URL in your WHOOP Developer Portal:

```
https://your-domain.com/api/integrations/whoop/callback
```

### Common Issues

**Problem**: Users are redirected to localhost after signing in on production.

**Solution**:

1. Check that `NUXT_AUTH_ORIGIN` is set to your production URL (not localhost)
2. Verify that OAuth provider callback URLs include your production domain
3. Restart your production server after updating environment variables

**Problem**: "Redirect URI mismatch" error from Google.

**Solution**:

1. Ensure the exact callback URL is added to Google OAuth Console
2. Match the protocol (http vs https) - production should use https
3. Don't include trailing slashes

### Environment Variable Checklist for Production

- [ ] `NUXT_AUTH_ORIGIN` - Set to production URL
- [ ] `NUXT_PUBLIC_SITE_URL` - Set to production URL
- [ ] `DATABASE_URL` - Set to production database
- [ ] `DB_POOL_MAX` / `DB_POOL_IDLE_TIMEOUT_MS` / `DB_POOL_CONNECTION_TIMEOUT_MS` - Optional `pg.Pool` tuning for `@prisma/adapter-pg` (defaults: `10`, `30000`, `30000`; no `statement_timeout` because syncs and migrations share this client)
- [ ] `NUXT_AUTH_SECRET` - Set to a secure random string
- [ ] `GOOGLE_CLIENT_ID` - Production OAuth client
- [ ] `GOOGLE_CLIENT_SECRET` - Production OAuth secret
- [ ] Google OAuth Console - Callback URLs updated
- [ ] Strava API Settings - Callback domain updated (if applicable)
- [ ] WHOOP Developer Portal - Callback URL updated (if applicable)
- [ ] `EXPO_ACCESS_TOKEN` - Optional; recommended for production companion push (see [Expo Push](./expo-push.md))

### Testing Authentication

After deployment, test the authentication flow:

1. Visit your production site
2. Click "Sign in with Google"
3. Verify you're redirected to your production domain (not localhost)
4. Check that you can successfully sign in and access the dashboard

### Local Development

For local development, keep these values in your `.env` file:

```bash
NUXT_AUTH_ORIGIN="http://localhost:3099/api/auth"
NUXT_PUBLIC_SITE_URL="http://localhost:3099"
```

And ensure your OAuth providers also have localhost callback URLs configured for development.

## Blue-green releases

A push to `develop` releases to testing, and a push to `master` releases to production. Nothing is deployed from anyone's computer: `.github/workflows/deploy.yml` runs CI, builds the image, connects to the server over SSH and runs `scripts/deploy/vm/deploy.sh` there.

The server runs one Docker Compose stack per environment (`/opt/apps/coach-watts-dev` and `/opt/apps/coach-watts-prod`). A stack has two copies of the web app, `app-blue` and `app-green`, behind a small Traefik proxy. One copy serves visitors. A release starts the new version as the other copy, checks it, and then moves visitors and the worker to it, so the site stays up.

### What a release does

1. Starts the new version as the idle copy. It runs the migrations, then the server.
2. Checks it from inside the container: the health page, the database, Redis and the [smoke test](#smoke-test). If a check fails, the copy is stopped and visitors notice nothing.
3. Writes `proxy/active.yml`. The proxy reads it at once, without a restart, and sends new requests to the new copy.
4. Watches the site for 30 seconds, then moves the worker and waits until it reports the new version. If either fails, visitors and the worker go back.
5. Stops the previous copy after 60 seconds. Its container stays, for a quick rollback.

The worker is one service that stops before its new version starts, so two versions never take jobs or run a schedule at the same time. Chat turns are different: they run inside the web app, so both copies can pick them up while both are running.

Which copy is active is only written in `proxy/active.yml`. The versions are in the stack's `.env`: `BLUE_TAG`, `GREEN_TAG`, `WORKER_TAG` and `PREVIOUS_TAG`.

### Smoke test

It only reads, and it uses no account, so it does **not** check pages behind the sign-in, chat, uploads or syncs. Try those by hand after a big release. It checks that public pages open, their scripts load, Google sign-in returns to this site, and private data needs a sign-in.

- **Before visitors move**, the release runs it inside the new copy (`smoke.ts --local`). A failure stops the release.
- **After the release**, GitHub runs it against the public address and opens the home page and the login page in Chrome, if the environment has the variable `VM_SITE_URL`. A failure turns the run red, but visitors stay on the new version: look at the site, and roll back if needed. Cloudflare can stop these checks too, and the output says so.
- **From your own computer**, which also works for a private site if you are on its network:

  ```bash
  node scripts/deploy/smoke.ts https://testing.coachwatts.com
  ```

The answers about Redis, storage and the worker come from `/api/health?deep=1`. They never change the status code of the health page.

### GitHub release

After a release of `master` that passed all checks, the job **GitHub release** publishes it under [Releases](https://github.com/watt-mind/coach/releases). Going back to an earlier version changes nothing there.

In the pull request to `master`, raise `version` in `package.json` and describe the changes for users in `public/content/releases/v<version>.md`. They also appear on the public page `/changelog`. How to write them: [release-notes.md](./release-notes.md).

Without a new version, the job takes the next patch number, and without that file GitHub lists the merged pull requests. If the job fails, the deployment is not affected: run that job again. It publishes nothing once `master` has a newer commit.

### Rolling back

Run the workflow **Build and Deploy** on the branch with the action `rollback`. It starts the previous version again, checks it and switches, without a new build. This takes a few minutes. The action `status` shows what runs.

A rollback waits for a release that is already running, and newer pushes cannot cancel it. It does not wait for a push that is still in CI or building, and it does not stop later ones: **the next release puts the newest code back**. Cancel a run that is still building, and revert the faulty change before you merge anything else.

A second rollback goes forward again, to the version that the first one left. Compose's own messages are not in the public log of the workflow, but in `.deploy.log` in the stack's folder on the server.

A rollback does not undo migrations. If a migration **fails**, Prisma refuses to run any version until that is resolved: the active copy keeps serving, but would not start again after a restart. Fix it at once with `prisma migrate resolve`, see the [Prisma guide](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing).

### Rebuilding without the cache

Image builds reuse layers from the shared `:buildcache` image. If a build fails in a step that the commit did not touch, and running it again fails the same way, a cached layer may be bad. Run the workflow **Build and Deploy** on the branch with the action `release` and **no_cache** ticked. It rebuilds every layer, replaces the cache, and then releases the newest commit of that branch as usual. Leave it off otherwise, because the build takes longer. Other actions build nothing and ignore it. Re-running a build of the same commit after changing the Sentry token also needs **no_cache**, because the secret isn't part of the cache key.

### The user in the container

The app and the worker run as `node` (uid 1000), not as root. Under `/app` they can write only to `/app/backups`; `/tmp` and the home folder `/home/node` are writable too. A mounted volume or secret must be readable, and if needed writable, for uid 1000.

### Migrations

For a short time the previous version runs on the new schema, and after a rollback it stays there. So a migration must not break the version before it:

- **Remove or rename a column or table:** first release code that no longer uses it, then remove it in the next release.
- **Add a required column:** give it a default, or add it as optional, fill it, and make it required in a later release.

`tests/unit/scripts/migration-safety.test.ts` checks this for new migrations. If a flagged migration is safe, say why in the file: `-- blue-green-safe: <reason>`.

### Setting up a server

`scripts/deploy/vm/docker-compose.yml` is the template of a stack. The file on the server also has all settings, the cache and, on testing, the database.

1. Install the script outside of any checkout: `install -m 755 deploy.sh /opt/apps/bin/deploy-coach-watts`. **Install it again after you change it.** CI can't do that, on purpose: a change to the repository must not widen what the deploy key can do.
2. Create one SSH key for each environment. In `authorized_keys`, limit it to the script and to the private network:

   ```
   command="/opt/apps/bin/deploy-coach-watts dev",restrict,from="100.64.0.0/10" ssh-ed25519 AAAA...
   ```

   The files in the stack's folder must belong to the user who logs in with it, also `.deploy.lock`.

3. In the Tailscale admin console, create the tag `tag:ci`, allow it to reach port 2222 of the host and nothing else, and create an OAuth client that may add devices with that tag (scope `auth_keys`).
4. Add these secrets to the GitHub environment (`staging` or `production`): `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET`, `VM_DEPLOY_SSH_KEY`, `VM_DEPLOY_HOST` (the address on the private network) and `VM_DEPLOY_KNOWN_HOSTS` (the line for `[address]:2222`).
5. Optionally set the environment variable `VM_SITE_URL`, if GitHub's runner can open that address.

### Converting a stack with one copy

The proxy gets its own port and name, so the current app keeps serving until everything is checked.

1. Copy `docker-compose.yml` and `.env` to a safe place.
2. In `.env`, set `BLUE_TAG`, `GREEN_TAG` and `WORKER_TAG` to the current `IMAGE_TAG`, set `PREVIOUS_TAG` to the content of `.previous-tag` (leave it empty without that file), and add `COMPOSE_PROFILES=blue`. The tags must have the form `sha-<full commit>`, not a name like `develop`. Write `proxy/active.yml` for blue, as `route_to` in `deploy.sh` does.
3. In `docker-compose.yml`, replace `app` with `proxy`, `app-blue` and `app-green` from the template, and let the worker use `WORKER_TAG`. Compare the result of `docker compose config` with the one from before: the settings must be the same.
4. Start both: `docker compose up -d --no-deps app-blue proxy`. The old container keeps running. Leave out `--remove-orphans`.
5. Check `curl http://127.0.0.1:<proxy port>/api/health?deep=1`.
6. Point the tunnel (production) or the tailnet proxy (testing) at the new proxy. Both read that without a restart.
7. Install the new `deploy.sh`, and check it with the workflow action `status`.
8. Stop and remove the old container after a minute without requests.

To undo it before step 8, point the tunnel or the tailnet proxy at the old address again, and restore the two files and the old script.

### Changing settings

Edit `.env` and, for a new setting, `x-app-environment` in `docker-compose.yml`, which both copies share. Then run the workflow with the action `release`: it starts the idle copy with the new settings and switches to it. The worker has its own list. `docker compose up -d` applies them too, but replaces the active copy, with a gap.

## Worker crashes and logs

### What the worker reports itself

In production `cli/worker/index.ts start` runs the worker as a child process. When the worker is killed or aborts, the parent:

- ends with the code a shell would give, so running out of heap memory still shows as **134** (`SIGABRT`) and a kill by the kernel as **137** (`SIGKILL`),
- logs one line that starts with `[Worker] Crash:`,
- sends the event `Worker process crashed: ...` to Sentry, with the memory use and the reason that Node gave. This needs `SENTRY_DSN` in the environment of the **worker**, which has its own list.

The parent cannot report anything if the whole container is killed. The `[Stats]` line, every 30 seconds, shows the memory use, so the logs before a crash tell whether it was growing.

| Exit code | Usual cause                                                                                                                                                  |
| :-------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 134       | V8 reached its heap limit (`JavaScript heap out of memory`), or a native module aborted. The crash line says which.                                          |
| 137       | The kernel stopped the process: the container or the server is out of memory. Also a stop that took longer than the grace period.                            |
| 1         | An uncaught error, which the worker sends to Sentry itself, or a restart after it lost Redis. Before CW-214, a crash that hid behind the parent also gave 1. |

### Keeping container logs after a crash

By default Docker deletes the logs of a container together with the container, and a release replaces the container. This is a setting on the server, not in this repository. These steps send the logs to the journal of the server, where they stay:

1. On the server, keep the journal on disk and give it a size limit:

   ```bash
   sudo mkdir -p /var/log/journal /etc/systemd/journald.conf.d
   printf '[Journal]\nStorage=persistent\nSystemMaxUse=4G\n' | sudo tee /etc/systemd/journald.conf.d/coach.conf
   sudo systemctl restart systemd-journald
   ```

2. Check with a throwaway container that the logs survive:

   ```bash
   docker run --detach --name log-test \
     --log-driver journald --log-opt tag=log-test \
     node:24-slim node -e "console.log('before the crash'); process.abort()"
   sleep 5
   docker rm log-test
   journalctl CONTAINER_TAG=log-test --no-pager   # has to show "before the crash"
   ```

3. Add this to the `worker` service in the stack file, and the same with the tag `coach-app` to each copy of the web app. The next release applies it.

   ```yaml
   logging:
     driver: journald
     options:
       tag: coach-worker
   ```

`docker compose logs` still works with this driver. To read the logs of a container that is gone:

```bash
journalctl CONTAINER_TAG=coach-worker --since "2 hours ago" --no-pager
```

The journal then holds application logs, which can name people. Keep its size limit, and access to the server, as strict as for the database backups.

### Memory of the worker

The heap limit of the worker is 8 GB. A lower memory limit on the container makes the kernel kill it first (137). See what is set, in bytes. `0` means no limit:

```bash
docker inspect coach-watts-prod-worker-1 --format '{{.HostConfig.Memory}}'
```

For another heap limit, set `NODE_OPTIONS=--max-old-space-size=<MB>` in the environment of the worker, to about 75% of the container limit.
