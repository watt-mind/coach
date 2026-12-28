/**
 * Posts the notes of a production version to the #changelog room on Discord
 * (docs/04-guides/release-notes.md).
 *
 *   node scripts/deploy/discord-release.ts <tag> [--dry-run]
 *
 * Reads DISCORD_WEBHOOK_CHANGELOG. Runs on Node 24 without dependencies.
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseReleaseNote, type ReleaseNote } from '../../shared/release-notes.ts'

const SITE = 'https://coachwatts.com'
/** Discord refuses embeds whose title or description is longer than this. */
const MAX_TITLE = 256
const MAX_DESCRIPTION = 4096

/** One message per release. Notes that are too long end at a whole line, with a link to the rest. */
export function discordMessage(note: ReleaseNote) {
  const url = `${SITE}/changelog#${note.version}`
  const text = note.content.replaceAll('](/', `](${SITE}/`)
  const more = `\n\n[Read all changes](${url})`

  let description = text
  if (text.length > MAX_DESCRIPTION) {
    const room = text.slice(0, MAX_DESCRIPTION - more.length + 1)
    const end = room.lastIndexOf('\n')
    // A heading must not be left without its entries.
    description = room.slice(0, end).replace(/(\s*\n### .*)?\s*$/, '') + more
  }

  return {
    embeds: [
      {
        title: [note.version, note.title].filter(Boolean).join(': ').slice(0, MAX_TITLE),
        url,
        description,
        color: 0x28a745
      }
    ],
    allowed_mentions: { parse: [] }
  }
}

async function main() {
  const tag = process.argv[2]
  if (!tag) throw new Error('Needs the tag of the release, for example v0.5.36.')

  const file = `public/content/releases/${tag}.md`
  const note = existsSync(file) && parseReleaseNote(`${tag}.md`, readFileSync(file, 'utf8'))
  if (!note) return console.log(`::warning::Nothing posted to Discord: ${tag} has no notes.`)

  const message = discordMessage(note)
  if (process.argv.includes('--dry-run')) return console.log(JSON.stringify(message, null, 2))

  const webhook = process.env.DISCORD_WEBHOOK_CHANGELOG
  if (!webhook) {
    return console.log(
      '::warning::Nothing posted: the secret DISCORD_WEBHOOK_CHANGELOG is missing.'
    )
  }
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) {
    throw new Error(`Discord answered ${response.status}: ${await response.text()}`)
  }
  console.log(`Posted ${tag} to Discord.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : error}`)
    process.exit(1)
  })
}
