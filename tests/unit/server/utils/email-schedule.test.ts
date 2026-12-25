import { describe, expect, it } from 'vitest'
import { isWithinPreferredEmailTime } from '../../../../server/utils/email-schedule'

describe('isWithinPreferredEmailTime', () => {
  const at = (time: string) =>
    isWithinPreferredEmailTime({
      timezone: 'UTC',
      preferredTime: '23:30',
      now: new Date(`2026-12-21T${time}:00Z`)
    })

  it('accepts the minutes around the preferred time', () => {
    expect(at('23:00')).toBe(true)
    expect(at('23:59')).toBe(true)
  })

  it('does not reach across midnight to the start of the same day', () => {
    expect(at('00:20')).toBe(false)
  })
})
