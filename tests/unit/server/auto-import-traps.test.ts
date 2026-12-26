import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The auto-import scanner reads `as const` followed by a call on the next statement
 * (`} as const\n\ndefineRouteMeta(...)`) as the declaration `const defineRouteMeta`, so it adds
 * no import and the built route fails with a ReferenceError. Type checks don't see it.
 */
const TRAP = /\bas\s+const\s+(?!function\b|if\b|for\b|while\b|switch\b)([\w$]+)\s*\(/

describe('auto-imports after "as const"', () => {
  it('matches the pattern that broke a route', () => {
    expect(TRAP.test('const a = { b: 1 } as const\n\ndefineRouteMeta({})')).toBe(true)
    expect(TRAP.test('const a = { b: 1 } as const\n\nexport default defineEventHandler()')).toBe(
      false
    )
  })

  it('has no call directly after "as const" in app and server code', () => {
    const files = execFileSync('git', ['ls-files', 'app', 'server'], { encoding: 'utf8' })
      .split('\n')
      .filter((file) => /\.(ts|vue)$/.test(file) && !file.endsWith('.test.ts'))

    expect(files.length).toBeGreaterThan(100)
    expect(files.filter((file) => TRAP.test(readFileSync(file, 'utf8')))).toEqual([])
  })
})
