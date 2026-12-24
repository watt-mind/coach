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

describe('member area styles', () => {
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
