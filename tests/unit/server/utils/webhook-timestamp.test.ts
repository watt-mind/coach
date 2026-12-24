import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logUnusualWebhookTimestamp } from '../../../../server/utils/webhook-timestamp'

describe('logUnusualWebhookTimestamp (CW-694)', () => {
  const now = Date.parse('2026-03-01T12:00:00Z')
  const log = (timestamp: string) => {
    logUnusualWebhookTimestamp('oura', timestamp)
    return vi.mocked(console.warn).mock.calls[0]?.[1]
  }

  beforeEach(() => {
    vi.useFakeTimers({ now })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([String(now - 60_000), String(now / 1000 - 60), '2026-03-01T11:59:00Z'])(
    'reads %s as a recent delivery',
    (timestamp) => {
      expect(log(timestamp)).toBeUndefined()
    }
  )

  it.each([String(now - 3_600_000), String(now / 1000 - 3600), '2026-03-01T11:00:00Z'])(
    'logs the age of %s',
    (timestamp) => {
      expect(log(timestamp)).toEqual({ timestamp, ageSec: 3600 })
    }
  )

  it('logs a format it does not know', () => {
    expect(log('soon')).toEqual({ timestamp: 'soon' })
  })
})
