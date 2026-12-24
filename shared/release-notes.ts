export interface ReleaseNote {
  /** With the leading v, for example `v0.5.26`. */
  version: string
  /** `YYYY-MM-DD`, or null if the file has none. */
  date: string | null
  title: string | null
  /** Markdown without the version heading. */
  content: string
}

/** Reads one file of public/content/releases. The format is in docs/04-guides/release-notes.md. */
export function parseReleaseNote(fileName: string, source: string): ReleaseNote | null {
  const version = /^(v\d+\.\d+\.\d+)\.md$/.exec(fileName)?.[1]
  if (!version) return null

  const [, header = '', body = source] =
    /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source) ?? []
  const field = (name: string) =>
    new RegExp(`^${name}:[ \\t]*(.+)$`, 'm').exec(header)?.[1]?.trim() ?? null

  return {
    version,
    date: field('date'),
    title: field('title'),
    content: body.replace(/^\s*# .*\n+/, '').trim()
  }
}

/** Newest version first. */
export function compareReleases(a: ReleaseNote, b: ReleaseNote): number {
  return b.version.localeCompare(a.version, 'en', { numeric: true })
}
