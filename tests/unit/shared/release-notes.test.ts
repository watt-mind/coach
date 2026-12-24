import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareReleases, parseReleaseNote } from '../../../shared/release-notes'

const dir = resolve(__dirname, '../../../public/content/releases')

// Everybody can read these texts on /changelog.
const NOT_PUBLIC: Array<[string, RegExp]> = [
  ['a ticket or pull request number', /\b[A-Z]{2,5}-\d+\b|#\d{2,}\b/],
  ['an email address', /\S@\S+\.\S/],
  ['an internal address', /\blocalhost\b|\b[\w-]+\.(?:internal|local|lan|ts\.net)\b/i],
  ['a commit', /\b(?=[a-f]*\d)[0-9a-f]{7,40}\b/],
  ['a security detail', /vulnerab|exploit|leak|unauthori[sz]ed|bypass|\b(?:XSS|CSRF|SSRF|CVE)\b/i]
]

describe('the files in public/content/releases', () => {
  it.each(readdirSync(dir))('%s can be shown on the changelog', (file) => {
    const note = parseReleaseNote(file, readFileSync(join(dir, file), 'utf8'))

    expect(note?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(new Date(note!.date!).toISOString().slice(0, 10)).toBe(note!.date)
    expect(note!.title).toBeTruthy()
    expect(note!.title).not.toMatch(/[#*`]/)
    expect(note!.title!.length).toBeLessThanOrEqual(80)
    expect(note!.content).toMatch(/^- /m)
    // The page gives these texts a style: paragraphs, ### headings and lists.
    expect(note!.content).not.toMatch(/^#{1,2} |^#{4,} |^\||^---$/m)

    const text = `${note!.title}\n${note!.content}`
    expect(NOT_PUBLIC.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)).toEqual([])
  })
})

describe('parseReleaseNote', () => {
  it('reads the front matter and drops the version heading', () => {
    const source = '---\ndate: 2026-12-24\ntitle: News: part 2\n---\n\n# Release v1.2.3\n\nText\n'
    expect(parseReleaseNote('v1.2.3.md', source)).toEqual({
      version: 'v1.2.3',
      date: '2026-12-24',
      title: 'News: part 2',
      content: 'Text'
    })
  })

  it('still shows a file without front matter', () => {
    expect(parseReleaseNote('v1.2.3.md', '# Release v1.2.3\n\nText')).toEqual({
      version: 'v1.2.3',
      date: null,
      title: null,
      content: 'Text'
    })
  })

  it('ignores other files', () => {
    expect(parseReleaseNote('README.md', 'Text')).toBeNull()
  })
})

it('sorts by version, not by text', () => {
  const notes = ['v0.5.9', 'v0.6.0', 'v0.5.26'].map((version) => ({
    version,
    date: null,
    title: null,
    content: ''
  }))
  expect(notes.sort(compareReleases).map(({ version }) => version)).toEqual([
    'v0.6.0',
    'v0.5.26',
    'v0.5.9'
  ])
})
