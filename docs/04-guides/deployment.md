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

## Releases to a Compose host

`develop` deploys over SSH to a Docker Compose host on a private network (job `release-vm` in `.github/workflows/deploy.yml`). `master` still uses Dokploy and the blue-green releases below, until the repository variable `AZURE_VM_PROD_DEPLOY_ENABLED` is `true`.

The job connects and runs `scripts/deploy/vm/deploy.sh` on the host. That pulls the image of the commit, restarts the app and the worker, and waits until the database and Redis answer and both report the new commit. If they don't, it starts the previous image again.

Unlike a blue-green release, this **replaces the running containers**, so the site is unavailable while the new app starts and runs its migrations.

The workflow actions `release`, `rollback` and `status` work here; `prepare` and `finish` are only for Dokploy. A rollback does not undo migrations.

### Setting it up

1. On the host, install the script outside of any checkout: `install -m 755 deploy.sh /opt/apps/bin/deploy-coach-watts`. Install it again after you change it. The stack is in `/opt/apps/coach-watts-dev` or `/opt/apps/coach-watts-prod`, with the services `app` and `worker`, the image tag `${IMAGE_TAG}`, and the app port published on the host.
2. Create one SSH key for each environment. In `authorized_keys`, limit it to the script and to the private network:

   ```
   command="/opt/apps/bin/deploy-coach-watts dev",restrict,from="100.64.0.0/10" ssh-ed25519 AAAA...
   ```

3. In the Tailscale admin console, create the tag `tag:ci`, allow it to reach port 2222 of the host and nothing else, and create an OAuth client that may add devices with that tag (scope `auth_keys`).
4. Add these secrets to the GitHub environment (`staging` or `production`): `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET`, `VM_DEPLOY_SSH_KEY`, `VM_DEPLOY_HOST` (the address on the private network) and `VM_DEPLOY_KNOWN_HOSTS` (the line for `[address]:2222`).
5. Optionally set the environment variable `VM_SITE_URL` to run the [smoke test](#smoke-test) after each release. The runner must be able to open that address.

### Moving production

Set up the stack and the `production` secrets, check them with the script's `status`, then set `AZURE_VM_PROD_DEPLOY_ENABLED` to `true`. The next push to `master` deploys to the host. Delete the variable to go back to Dokploy.

## Blue-green releases

The stack has two copies of the web app, `blue` and `green`. One serves visitors. A release starts the new version as the other copy, checks it, and then moves visitors and the worker to it. It is on for a GitHub environment (`staging` for `develop`, `production` for `master`) once that environment has the variable `RELEASE_CONFIG` and the stack is converted. Without the variable, a push deploys through the Dokploy webhook as before, with a gap while the container is replaced.

### What a release does

`scripts/deploy/release.ts`, run by `.github/workflows/deploy.yml`:

1. Starts the new version as the idle copy. It runs the migrations, then the server.
2. Checks it through a route that only answers to the header `X-Release-Check: blue` or `green`, and only for `/api/health` and `/login`. It also has to reach Redis. If a check fails, the copy is stopped and visitors notice nothing.
3. Raises the priority of its Traefik routes, and moves the worker to the same version. Both copies have a route all the time, so there is no moment without one.
4. Watches the public address for 30 seconds, then runs the [smoke test](#smoke-test). If either fails, visitors and the worker go back.
5. Stops the previous copy after 60 seconds, because an idle copy costs about 1 GB of memory.

The worker is one service that stops before its new version starts, so two versions never take jobs at the same time. Chat turns are different: they run inside the web app, so both copies can pick them up while both are running.

The state is in the Environment tab of the stack in Dokploy (`ACTIVE_COLOR`, `BLUE_TAG`, `GREEN_TAG`, `WORKER_TAG` and so on). Pressing **Deploy** there does not change the version.

### Smoke test

Every release runs it. It only reads, and it uses no account, so it does **not** check pages behind the sign-in, chat, uploads or syncs. Try those by hand after a big release.

| Check                                                                                                        | When it fails                                       |
| :----------------------------------------------------------------------------------------------------------- | :-------------------------------------------------- |
| The new version can use Redis                                                                                | Stops before the switch                             |
| The account for file storage may upload                                                                      | Warning                                             |
| The worker runs the new version (it reports every 10 seconds, and has 5 minutes)                             | Goes back                                           |
| Public pages open, their scripts load, Google sign-in returns to this site, and private data needs a sign-in | Goes back, unless it was wrong before the release   |
| The home page and the login page start in Chrome                                                             | The run fails, but visitors stay on the new version |

The last two need a site that the runner may open, so they are skipped if `checkMiddlewares` is set. A rollback runs the same checks, but only warns.

Checks that Cloudflare stops are listed as a warning and never make a release go back. If it even hides whether visitors have moved, the run fails and both versions keep running. One or two bad answers after a long block don't make a release go back either: it takes three in a row at the end of the check. Look at the site yourself and do what the message of the run says: a rollback is right after an unconfirmed switch, but not after an unconfirmed way back. A rollback that Cloudflare stops before the switch can be run again once the block ends, and it leaves a copy running that already was.

- **Now, without a release:** run the workflow with the action `status`.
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

Run the workflow **Build and Deploy** on the branch with the action `rollback`. It starts the previous version again, checks it and switches, without a new build. This takes a minute or two, plus the time to download the image if the server no longer has it. The action `status` shows what runs.

A rollback waits for a release that is already running, and newer pushes cannot cancel it. It does not wait for a push that is still in CI or building, and it does not stop later ones: **the next release puts the newest code back**. Cancel a run that is still building, and revert the faulty change before you merge anything else.

A rollback does not undo migrations.

### Rebuilding without the cache

Image builds reuse layers from the shared `:buildcache` image. If a build fails in a step that the commit did not touch, and running it again fails the same way, a cached layer may be bad. Run the workflow **Build and Deploy** on the branch with the action `release` and **no_cache** ticked. It rebuilds every layer, replaces the cache, and then releases the newest commit of that branch as usual. Leave it off otherwise, because the build takes longer. Other actions build nothing and ignore it. Re-running a build of the same commit after changing the Sentry token also needs **no_cache**, because the secret isn't part of the cache key.

### The user in the container

The app and the worker run as `node` (uid 1000), not as root. Under `/app` they can write only to `/app/backups`; `/tmp` and the home folder `/home/node` are writable too. A mounted volume or secret must be readable, and if needed writable, for uid 1000.

### Migrations

For a short time the previous version runs on the new schema, and after a rollback it stays there. So a migration must not break the version before it:

- **Remove or rename a column or table:** first release code that no longer uses it, then remove it in the next release.
- **Add a required column:** give it a default, or add it as optional, fill it, and make it required in a later release.

`tests/unit/scripts/migration-safety.test.ts` checks this for new migrations. If a flagged migration is safe, say why in the file: `-- blue-green-safe: <reason>`.

### Turning it on

Do `staging` first. For each environment:

1. Create an API key in Dokploy with **rate limiting off**. A key made without that setting allows 10 requests a day, and one release needs far more. When they are used up, Dokploy answers 401.
2. In GitHub, under Settings > Environments, add the secret `DOKPLOY_API_KEY` and the variable `RELEASE_CONFIG`:

   ```json
   {
     "dokployUrl": "https://dokploy.example.com",
     "composeId": "<id of the stack>",
     "app": "app",
     "worker": "worker",
     "hosts": ["example.com", "www.example.com"],
     "certResolver": "letsencrypt",
     "tlsOptions": "<Traefik TLS options, optional>",
     "middlewares": ["<Traefik middlewares for visitors>"],
     "checkMiddlewares": [],
     "connectTo": "<IP address, if the runner can't resolve the host>"
   }
   ```

   `checkMiddlewares` is for a site that only a private network may open: it lets the runner reach the check routes, which show nothing but the health page and the login page. One of them follows the visitors, so the runner can see a switch. Leave it out otherwise, and the check route gets the same middlewares as the site.

3. Run the workflow with the action `prepare`. It adds both copies, stopped, next to the current service, which keeps serving. It also replaces the domains in Dokploy with labels in the stack file. **Don't add domains in Dokploy afterwards:** its routes would not have the same middlewares and TLS options.
4. Release: push to the branch, or run the workflow with the action `release`.
5. After the second release, run the action `finish`. It removes the old service. Until then, a rollback of the first release goes back to it.

### Changing settings

Edit `x-app-environment` in the stack file in Dokploy, which both copies share, and press **Deploy**. The active copy is replaced by one with the new settings, which has to be healthy before the old one stops. The worker has its own list.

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

By default Docker deletes the logs of a container together with the container, and Swarm keeps only the last 5 tasks of a service. This is a setting on the server, not in this repository. These steps send the logs to the journal of the server, where they stay:

1. On the server, keep the journal on disk and give it a size limit:

   ```bash
   sudo mkdir -p /var/log/journal /etc/systemd/journald.conf.d
   printf '[Journal]\nStorage=persistent\nSystemMaxUse=4G\n' | sudo tee /etc/systemd/journald.conf.d/coach.conf
   sudo systemctl restart systemd-journald
   ```

2. Check with a throwaway service that the logs survive:

   ```bash
   docker service create --detach --name log-test --restart-condition none \
     --log-driver journald --log-opt tag=log-test \
     node:24-slim node -e "console.log('before the crash'); process.abort()"
   sleep 30
   docker service rm log-test
   journalctl CONTAINER_TAG=log-test --no-pager   # has to show "before the crash"
   ```

3. In Dokploy, add this to the `worker` service in the stack file, and the same with the tag `coach-app` to each copy of the web app. Then press **Deploy**, which restarts them.

   ```yaml
   logging:
     driver: journald
     options:
       tag: coach-worker
   ```

4. Keep more of the task history: `docker swarm update --task-history-limit 20`. This applies to every service of the swarm.

`docker service logs` and the log view of Dokploy still work with this driver. To read the logs of a container that is gone:

```bash
journalctl CONTAINER_TAG=coach-worker --since "2 hours ago" --no-pager
```

The journal then holds application logs, which can name people. Keep its size limit, and access to the server, as strict as for the database backups.

### Memory of the worker

The heap limit of the worker is 8 GB. A lower memory limit on the container makes the kernel kill it first (137). See what is set, in bytes. `null`, or no `MemoryBytes`, means no limit:

```bash
docker service inspect <stack>_worker --format '{{json .Spec.TaskTemplate.Resources.Limits}}'
```

For another heap limit, set `NODE_OPTIONS=--max-old-space-size=<MB>` in the environment of the worker, to about 75% of the container limit.
