import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = join(__dirname, '../../../app')

// The debug screens, the brand manual and the landing page have their own look.
const OTHER_LOOK = [
  /^components\/(brand|landing)\//,
  /^components\/layout\/Public(Header|Footer)\.vue$/,
  /^pages\/debug\//,
  /^pages\/brand-manual\.vue$/
]

const FORBIDDEN =
  /(?<![\w-])(?:uppercase|italic|font-(?:black|extrabold)|tracking-(?:wide|wider|widest)|text-\[\d+px\])(?![\w-])/

const files = ['components', 'layouts', 'pages']
  .flatMap((dir) =>
    readdirSync(join(APP, dir), { recursive: true, encoding: 'utf8' }).map((file) =>
      join(dir, file)
    )
  )
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.vue') && !OTHER_LOOK.some((pattern) => pattern.test(file)))

const PALETTE =
  'gray|slate|zinc|neutral|stone|red|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|orange|amber|yellow|lime'
// Fixed palette steps, see-through surfaces, gradients and other corner sizes or weights.
const FORBIDDEN_LOOK = new RegExp(
  [
    `(?<![\\w-])(?:text|bg|border|ring|fill|stroke|from|via|to|divide|outline|accent)-(?:${PALETTE})-\\d{2,3}`,
    '(?<![\\w-])bg-(?:default|muted|elevated)/\\d+',
    '(?<![\\w-])bg-(?:gradient|linear|radial|conic)-',
    '(?<![\\w-])rounded(?:-[tblr]{1,2})?-(?:2xl|3xl)',
    '(?<![\\w-])rounded-none sm:rounded',
    '(?<![\\w-])font-bold(?![\\w-])',
    'i-heroicons-',
    '#[0-9a-fA-F]{6}(?![\\w])',
    'rgba?\\(\\s*\\d'
  ].join('|')
)

// Colours that are data or somebody else's: provider brands, map styles and drawn pictures.
const OWN_COLOURS = [
  /^components\/ui\/SportIcon\.vue$/, // the one place for the colours of sports
  /^components\/dashboard\/ShareCoachWattsModal\.vue$/, // QR code: black on white
  /^components\/auth\/AuthProviderButtons\.vue$/, // Strava
  /^components\/profile\/BasicSettings\.vue$/, // Strava
  /^components\/settings\/ConnectedApps\.vue$/ // Telegram
]

describe('member area styles', () => {
  it('takes every colour, surface and corner from the theme', () => {
    const found = files
      .filter((file) => !OWN_COLOURS.some((pattern) => pattern.test(file)))
      .flatMap((file) =>
        readFileSync(join(APP, file), 'utf8')
          .split('\n')
          .flatMap((line, index) => {
            const match = line.match(FORBIDDEN_LOOK)
            return match ? [`${file}:${index + 1} ${match[0]}`] : []
          })
      )

    expect(found).toEqual([])
  })

  it('uses the text styles of docs/04-guides/frontend-patterns.md', () => {
    const found = files.flatMap((file) =>
      readFileSync(join(APP, file), 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          [...line.matchAll(/class="([^"]*)"|'([^']*)'/g)]
            .map((match) => match[1] ?? match[2] ?? '')
            .filter((classes) => classes.includes('-') && FORBIDDEN.test(classes))
            .map((classes) => `${relative('.', file)}:${index + 1} ${classes}`)
        )
    )

    expect(found).toEqual([])
  })

  it('gives every dialog the same frame: title, body, footer', () => {
    // The search over the documentation is a command palette, not a dialog with a title bar.
    const own = ['components/docs/DocsSearch.vue']
    const found = files
      .filter((file) => !own.includes(file))
      .filter((file) =>
        (readFileSync(join(APP, file), 'utf8').match(/<UModal\b[\s\S]*?<\/UModal>/g) ?? []).some(
          (dialog) => dialog.includes('#content') || dialog.includes('banner_exit')
        )
      )

    expect(found).toEqual([])
  })

  it('leaves the size, weight and corner of a button to the theme', () => {
    const own = /^(?:components\/events\/PublicEventLanding\.vue|pages\/share\/|pages\/index\.vue)/
    const look =
      /(?<![\w:-])(?:font-(?:medium|semibold)|text-(?:2xs|xs|sm)|rounded-(?:md|lg|xl)|shadow-\w+)(?![\w-])/
    const found = files
      .filter((file) => !own.test(file))
      .flatMap((file) =>
        (readFileSync(join(APP, file), 'utf8').match(/<UButton\b(?:[^>"]|"[^"]*")*>/g) ?? [])
          .map((button) => button.match(/\sclass="([^"]*)"/)?.[1] ?? '')
          .filter((classes) => look.test(classes))
          .map((classes) => `${file} ${classes}`)
      )

    expect(found).toEqual([])
  })

  it('gives a page one edge: titles start where the cards start', () => {
    const found = files.filter((file) =>
      readFileSync(join(APP, file), 'utf8').includes('px-1 sm:px-0')
    )

    expect(found).toEqual([])
  })

  it('writes numbers the way the interface language does', () => {
    // toFixed() always writes a point. Text goes through formatNumber(). Admin pages are English only.
    const translated = files.filter((file) => !file.startsWith('pages/admin/'))
    const found = translated.filter((file) =>
      (readFileSync(join(APP, file), 'utf8').match(/\{\{(?:(?!\}\})[\s\S])*\}\}/g) ?? []).some(
        (interpolation) => interpolation.includes('.toFixed(')
      )
    )

    expect(found).toEqual([])
  })
})
