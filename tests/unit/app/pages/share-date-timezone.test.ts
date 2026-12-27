// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('calendar-date pages format @db.Date values in UTC', () => {
  it.each([
    ['share wellness page', 'app/pages/share/wellness/[token].vue'],
    ['share nutrition page', 'app/pages/share/nutrition/[token].vue']
  ])('%s uses timeZone UTC in formatDate', (_label, relPath) => {
    const source = readFileSync(resolve(process.cwd(), relPath), 'utf8')
    const match = source.match(/function formatDate[\s\S]*?\n\s*\}/)
    expect(match?.[0]).toContain("timeZone: 'UTC'")
    expect(match?.[0]).not.toContain('timeZone: timezone.value')
  })

  it('WeeklyCompliance header dates use timeZone UTC', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'app/components/coaching/WeeklyCompliance.vue'),
      'utf8'
    )
    expect(source).not.toContain('timeZone: timezone')
    expect(source).toContain("timeZone: 'UTC'")
  })
})
