import { describe, expect, it } from 'vitest'
import { timestampRange } from './local-days'

describe('timestampRange', () => {
  const day = (date: string) =>
    [new Date(`${date}T00:00:00.000Z`), new Date(`${date}T23:59:59.999Z`)] as const

  it('starts on the chosen day where a clock change skips midnight', () => {
    const { gte, lte } = timestampRange(...day('2026-09-06'), 'America/Santiago')

    expect(gte.toISOString()).toBe('2026-09-06T04:00:00.000Z')
    expect(lte.toISOString()).toBe('2026-09-07T02:59:59.999Z')
  })

  it('bounds an ordinary day by its two midnights', () => {
    const { gte, lte } = timestampRange(...day('2026-06-01'), 'Europe/Budapest')

    expect(gte.toISOString()).toBe('2026-05-31T22:00:00.000Z')
    expect(lte.toISOString()).toBe('2026-06-01T21:59:59.999Z')
  })
})
