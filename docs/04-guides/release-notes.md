# Release notes and changelog

One file per release, `public/content/releases/v<version>.md`, feeds every place that shows what changed:

- the public page `/changelog`
- the "What's New" message on the dashboard, which shows the newest file
- the release notes in the settings
- the [GitHub release](./deployment.md#github-release)
- the #changelog room on [Discord](https://discord.gg/dPYkzg49T9)

Add the file in the pull request to `master`, together with the new `version` in `package.json`. The page shows it as soon as that release is live. The texts are part of the server bundle, so a correction needs a release too.

### Discord

After the GitHub release of a new version, the job **Discord changelog** in `deploy.yml` posts the file as one message, with a link to `/changelog`. It cuts notes that are longer than Discord's 4,096 characters. The room's webhook is the repository secret `DISCORD_WEBHOOK_CHANGELOG`; you make a new one in Discord under Edit Channel > Integrations > Webhooks. If the post is missing, look at the job and run it again. It doesn't affect the deployment.

`node scripts/deploy/discord-release.ts v0.5.36 --dry-run` shows the message without posting it.

## Format

```markdown
---
date: 2026-12-24
title: Fairer plans, guided setup and more accurate numbers
---

# Release v0.5.26

One or two sentences, only if they help.

### New

- **Food search.** What the reader can do now, in one or two sentences.

### Improved

### Fixed
```

- `date` is the day of the release. `title` names the two or three changes that matter most, in up to 80 characters.
- Leave out sections without entries. Use only `###` headings, paragraphs and lists.
- `tests/unit/shared/release-notes.test.ts` checks the format.

## What to write

- Write for athletes and coaches, in plain words: what is different for them, not how it was built. Leave out internal work.
- List only what is live and switched on for everybody, or say who gets it.
- Say it openly when numbers change or something works differently than before.
- The page is public: no names or data of users, no ticket numbers, and nothing about a security problem.
