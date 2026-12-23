import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const adminDir = resolve(__dirname, '../../../app/pages/admin')

const pages = readdirSync(adminDir, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.vue'))
  .map((file) => relative(adminDir, join(adminDir, file)))

describe('admin pages', () => {
  it('are found', () => {
    expect(pages.length).toBeGreaterThan(0)
  })

  it.each(pages)('%s uses the admin route middleware', (page) => {
    const source = readFileSync(join(adminDir, page), 'utf8')

    expect(source).toMatch(/definePageMeta\(\{[^}]*middleware:\s*(\[[^\]]*)?['"]admin['"]/)
  })
})
