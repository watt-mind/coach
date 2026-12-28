/**
 * Publishes the GitHub release of a production version (docs/04-guides/deployment.md).
 *
 *   node scripts/deploy/github-release.ts <commit>
 *
 * Reads GITHUB_REPOSITORY and GITHUB_TOKEN. Runs on Node 24 without dependencies.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export type Api = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<any>

type Version = [number, number, number]

function parseVersion(tag: string): Version | null {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag)
  return match && [Number(match[1]), Number(match[2]), Number(match[3])]
}

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** The version in package.json, or the next patch version if that one is not newer than the last. */
export function nextTag(
  packageVersion: string,
  tags: string[]
): { tag: string; previous?: string } {
  const last = tags
    .map(parseVersion)
    .filter((version) => version !== null)
    .sort(compare)
    .at(-1)
  const own = parseVersion(`v${packageVersion}`)
  if (!own) throw new Error(`package.json has no plain version: ${packageVersion}`)
  if (!last) return { tag: `v${own.join('.')}` }

  const next = compare(own, last) > 0 ? own : [last[0], last[1], last[2] + 1]
  return { tag: `v${next.join('.')}`, previous: `v${last.join('.')}` }
}

/** The notes without their front matter and title. GitHub shows the title itself. */
export const withoutTitle = (notes: string) =>
  notes
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .replace(/^\s*# .*\n+/, '')
    .trim()

/** Null if master has moved on: the release of its newer commit covers this one. */
export async function publishRelease(options: {
  api: Api
  repository: string
  commit: string
  packageVersion: string
  readNotes: (tag: string) => string | null
}): Promise<{ tag: string; url: string; created: boolean } | null> {
  const { api, repository, commit, packageVersion, readNotes } = options
  const head: { sha: string } = await api('GET', `/repos/${repository}/commits/master`)
  if (head.sha !== commit) return null

  const releases: Array<{ tag_name: string; html_url: string }> = await api(
    'GET',
    `/repos/${repository}/releases?per_page=100`
  )
  // Unlike the refs, this names the commit of an annotated tag too.
  const tags: Array<{ name: string; commit: { sha: string } }> = await api(
    'GET',
    `/repos/${repository}/tags?per_page=100`
  )

  // The same commit can be released again, for example after a rollback.
  const released = releases.find((release) =>
    tags.some((tag) => tag.name === release.tag_name && tag.commit.sha === commit)
  )
  if (released) return { tag: released.tag_name, url: released.html_url, created: false }

  const { tag, previous } = nextTag(packageVersion, [
    ...tags.map(({ name }) => name),
    ...releases.map(({ tag_name }) => tag_name)
  ])
  const notes = readNotes(tag)
  const changes =
    previous && `**All changes:** https://github.com/${repository}/compare/${previous}...${tag}`
  const release = await api('POST', `/repos/${repository}/releases`, {
    tag_name: tag,
    target_commitish: commit,
    name: tag,
    ...(notes
      ? { body: [withoutTitle(notes), changes].filter(Boolean).join('\n\n') }
      : { generate_release_notes: true, ...(previous && { previous_tag_name: previous }) })
  })
  return { tag, url: release.html_url, created: true }
}

function githubApi(token: string): Api {
  return async (method, path, body) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28'
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000)
    })
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} to ${method} ${path}`)
    }
    return response.json()
  }
}

async function main() {
  const commit = process.argv[2]
  const { GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = process.env
  if (!commit || !repository || !token) {
    throw new Error('Needs a commit, GITHUB_REPOSITORY and GITHUB_TOKEN.')
  }
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const release = await publishRelease({
    api: githubApi(token),
    repository,
    commit,
    packageVersion: version,
    readNotes: (name) => {
      const file = `public/content/releases/${name}.md`
      return existsSync(file) ? readFileSync(file, 'utf8') : null
    }
  })
  if (!release) return console.log('Nothing published: master has a newer commit.')
  const { tag, url, created } = release
  // The next job posts a new release to Discord, once.
  if (created && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `published=${tag}\n`)
  }
  console.log(`${created ? 'Published' : 'Already published'}: ${tag} ${url}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : error}`)
    process.exit(1)
  })
}
