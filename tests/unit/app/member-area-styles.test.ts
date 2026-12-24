import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = join(__dirname, '../../../app')

// Public, marketing and admin screens have their own look.
const OTHER_LOOK = [
  /^components\/(admin|brand|docs|landing|public|share)\//,
  /^components\/PricingPlanCard\.vue$/,
  /^components\/(events\/PublicEventLanding|layout\/PublicFooter|plans\/Public\w+)\.vue$/,
  /^pages\/(admin|auth|athlete|calendar|coach|coaches|debug|documentation|join|oauth|partners|share|training-plans)\//,
  /^pages\/(architecture|brand-manual|changelog|cookies|index|login|pricing|privacy|stories|support|terms|unsubscribe|works-with)\.vue$/,
  /^layouts\/(admin|docs|home|public|share|simple)\.vue$/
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
})
