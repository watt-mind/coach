import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const app = join(process.cwd(), 'app')
const pages = readdirSync(join(app, 'pages'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.vue'))
  .map((file) => ({ file, source: readFileSync(join(app, 'pages', file), 'utf8') }))
  .filter(({ source }) => source.includes("layout: 'home'"))

describe('dark-only public pages', () => {
  it('force dark mode through page meta', () => {
    expect(pages.length).toBeGreaterThan(0)
    const missing = pages.filter(({ source }) => !source.includes("colorMode: 'dark'"))
    expect(missing.map(({ file }) => file)).toEqual([])
  })

  it('leave the saved colour preference alone', () => {
    const layout = readFileSync(join(app, 'layouts', 'home.vue'), 'utf8')
    expect(layout).not.toContain('colorMode.preference')
  })
})
