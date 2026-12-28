import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { isHevyWorkoutInDateWindow } from '../../../../server/utils/hevy'
import {
  getSyncStart,
  withoutPendingHistory,
  withPendingHistory
} from '../../../../server/utils/sync-range'

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const requested = day('2026-03-23')
const start = (integration: Parameters<typeof getSyncStart>[0], from = requested) =>
  getSyncStart(integration, from, 'UTC')

describe('getSyncStart', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-03-30T12:00:00Z'), toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('reaches back a year while the first Intervals.icu import has not succeeded', () => {
    expect(start({ provider: 'intervals', initialSyncCompleted: false })).toEqual(day('2025-03-30'))
    expect(start({ provider: 'intervals', initialSyncCompleted: true })).toEqual(requested)
  })

  it('gives up a first import that failed nine times, so that routine syncs work', () => {
    const settings = { historySyncStart: '2025-03-20T00:00:00.000Z', historySyncTries: 9 }
    expect(start({ provider: 'intervals', initialSyncCompleted: false, settings })).toEqual(
      requested
    )
  })

  it('does not ask for the long window again when a later sync fails', () => {
    const failed = { provider: 'strava', lastSyncAt: day('2026-03-29'), syncStatus: 'FAILED' }
    expect(start(failed)).toEqual(requested)
  })

  it.each([
    ['strava', '2026-02-28'],
    ['whoop', '2025-12-30'],
    ['withings', '2025-12-30'],
    ['oura', '2025-12-30'],
    ['wahoo', '2025-12-30'],
    ['hevy', '2025-12-30'],
    ['liftosaur', '2025-12-30'],
    ['polar', '2025-12-30'],
    ['rouvy', '2026-02-28']
  ])('keeps the first window of %s until a sync has succeeded', (provider, expected) => {
    expect(start({ provider, lastSyncAt: null })).toEqual(day(expected))
    expect(start({ provider, lastSyncAt: new Date() })).toEqual(requested)
  })

  it('includes the first second of the first Hevy day in Tokyo', () => {
    const from = getSyncStart({ provider: 'hevy' }, requested, 'Asia/Tokyo').toISOString()
    expect(from).toBe('2025-12-29T15:00:00.000Z')
    const includes = (start_time: string) =>
      isHevyWorkoutInDateWindow({ start_time } as any, from).inWindow
    expect(includes('2025-12-30T00:00:00+09:00')).toBe(true)
    expect(includes('2025-12-29T23:59:59+09:00')).toBe(false)
  })

  it('uses the winter offset for a first day before daylight saving starts', () => {
    expect(getSyncStart({ provider: 'strava' }, requested, 'Europe/Berlin').toISOString()).toBe(
      '2026-02-27T23:00:00.000Z'
    )
  })

  it('leaves Garmin and an already longer range alone', () => {
    expect(start({ provider: 'garmin', lastSyncAt: null })).toEqual(requested)
    expect(start({ provider: 'strava', lastSyncAt: null }, day('2025-01-01'))).toEqual(
      day('2025-01-01')
    )
  })
})

describe('a long history import that failed', () => {
  const integration = {
    provider: 'intervals',
    initialSyncCompleted: true,
    settings: { historySyncStart: '2018-01-01T00:00:00.000Z' }
  }
  const recent = new Date('2026-01-01T00:00:00.000Z')

  it('is asked for again by the next sync', () => {
    expect(getSyncStart(integration, recent, 'UTC')).toEqual(new Date('2018-01-01T00:00:00.000Z'))
  })

  it('is given up after several runs, so that routine syncs work again', () => {
    const history = new Date('2018-01-01T00:00:00.000Z')
    let settings: Record<string, unknown> = {}
    const asksForHistory = () =>
      getSyncStart({ ...integration, settings }, recent, 'UTC').getTime() === history.getTime()
    for (let run = 1; run <= 9; run++) {
      settings = withPendingHistory(settings, history)!
      expect(asksForHistory()).toBe(run < 9)
    }
    // A routine sync changes nothing, and a success clears it
    expect(withPendingHistory(settings, new Date())).toBeNull()
    expect(withoutPendingHistory(settings, history)).toEqual({})
  })

  it('is noted for long ranges only and dropped once a run has covered it', () => {
    const now = new Date('2026-01-08T00:00:00.000Z')
    expect(withPendingHistory({}, recent, now)).toBeNull()
    expect(withPendingHistory({ a: 1 }, new Date('2018-01-01T00:00:00.000Z'), now)).toEqual({
      a: 1,
      ...integration.settings,
      historySyncTries: 1
    })
    expect(withoutPendingHistory(integration.settings, recent)).toBeNull()
    expect(
      withoutPendingHistory(integration.settings, new Date('2018-01-01T00:00:00.000Z'))
    ).toEqual({})
  })
})
