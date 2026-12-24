import { describe, expect, it, vi } from 'vitest'
import { nextTag, publishRelease, withoutTitle } from '../../../scripts/deploy/github-release'

const COMMIT = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)

function setup(options: {
  version: string
  tags: Record<string, string>
  notes?: string
  head?: string
}) {
  const api = vi.fn(async (method: string, path: string, _body?: any) => {
    if (method === 'POST') return { html_url: 'https://github.test/new' }
    if (path.endsWith('/commits/master')) return { sha: options.head ?? COMMIT }
    if (path.includes('/releases')) {
      return Object.keys(options.tags).map((tag) => ({
        tag_name: tag,
        html_url: `https://github.test/${tag}`
      }))
    }
    return Object.entries(options.tags).map(([name, sha]) => ({ name, commit: { sha } }))
  })
  const run = () =>
    publishRelease({
      api,
      repository: 'o/r',
      commit: COMMIT,
      packageVersion: options.version,
      readNotes: () => options.notes ?? null
    })
  const posted = () => api.mock.calls.find(([method]) => method === 'POST')?.[2]
  return { run, posted }
}

describe('nextTag', () => {
  it('takes a new version from package.json', () => {
    expect(nextTag('0.6.0', ['v0.5.9', 'v0.5.25'])).toEqual({ tag: 'v0.6.0', previous: 'v0.5.25' })
  })

  it('takes the next patch version if package.json was not raised', () => {
    expect(nextTag('0.5.25', ['v0.5.9', 'v0.5.25', 'mcp-v9.0.0', 'v1.0.0-beta'])).toEqual({
      tag: 'v0.5.26',
      previous: 'v0.5.25'
    })
  })

  it('works without any earlier tag', () => {
    expect(nextTag('0.1.0', [])).toEqual({ tag: 'v0.1.0' })
  })
})

it('removes only the front matter and the title of the notes', () => {
  const file = '---\ndate: 2026-12-24\ntitle: News\n---\n\n# Release v1.0.0\n\nText\n\n---\n\nEnd\n'
  expect(withoutTitle(file)).toBe('Text\n\n---\n\nEnd')
  expect(withoutTitle('# Release v1.0.0\n\nText\n\n# More\n')).toBe('Text\n\n# More')
})

describe('publishRelease', () => {
  it('publishes the written notes for the released commit', async () => {
    const { run, posted } = setup({
      version: '0.5.26',
      tags: { 'v0.5.25': OTHER },
      notes: '# Release v0.5.26\n\nNew things'
    })
    expect(await run()).toMatchObject({ tag: 'v0.5.26', created: true })
    expect(posted()).toEqual({
      tag_name: 'v0.5.26',
      target_commitish: COMMIT,
      name: 'v0.5.26',
      body: 'New things\n\n**All changes:** https://github.com/o/r/compare/v0.5.25...v0.5.26'
    })
  })

  it('lets GitHub write the notes if there are none', async () => {
    const { run, posted } = setup({ version: '0.5.25', tags: { 'v0.5.25': OTHER } })
    await run()
    expect(posted()).toMatchObject({
      tag_name: 'v0.5.26',
      generate_release_notes: true,
      previous_tag_name: 'v0.5.25'
    })
    expect(posted()).not.toHaveProperty('body')
  })

  it('publishes nothing for a commit that already has a release', async () => {
    const { run, posted } = setup({ version: '0.5.25', tags: { 'v0.5.25': COMMIT } })
    expect(await run()).toMatchObject({ tag: 'v0.5.25', created: false })
    expect(posted()).toBeUndefined()
  })

  it('publishes nothing for a commit that master has left behind', async () => {
    const { run, posted } = setup({ version: '0.5.26', tags: { 'v0.5.25': OTHER }, head: OTHER })
    expect(await run()).toBeNull()
    expect(posted()).toBeUndefined()
  })
})
