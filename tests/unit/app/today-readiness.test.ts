import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const TODAY = vi.hoisted(() => new Date('2026-12-25T00:00:00Z'))
vi.mock('../../../app/composables/useFormat', () => ({
  useFormat: () => ({ getUserLocalDate: () => TODAY })
}))

const day = (offset: number) => new Date(TODAY.getTime() - offset * 86_400_000).toISOString()
const baseline = (from: number) =>
  Array.from({ length: 10 }, (_, index) => ({
    date: day(from + index),
    hrv: 70 + (index % 3),
    restingHr: 48,
    sleepHours: 7.5
  }))

describe('useRecoveryReading', () => {
  let scope: ReturnType<typeof effectScope>
  beforeEach(() => (scope = effectScope()))
  afterEach(() => scope.stop())

  async function read(wellness: any[]) {
    const { useRecoveryReading } = await import('../../../app/composables/useRecoveryReading')
    return scope.run(() =>
      useRecoveryReading(() => ({ wellness, baselineDays: 30, deviations: 1 }))
    )!
  }

  it('compares the reading of today with what is usual', async () => {
    const reading = await read([{ date: day(0), hrv: 50, restingHr: 55 }, ...baseline(1)])
    expect(reading.isFromToday.value).toBe(true)
    expect(reading.status.value).toBe('Strained')
    expect(reading.statusColor.value).toBe('error')
  })

  it('knows that the latest reading is not from today', async () => {
    const reading = await read(baseline(2))
    expect(reading.isFromToday.value).toBe(false)
    expect(reading.latest.value.date).toBe(day(2))
    // It is shown, but says nothing about today
    expect(reading.usual.value).not.toBeNull()
    expect(reading.status.value).toBeNull()
  })

  it('gives no status on too few readings, and none without data', async () => {
    expect((await read([{ date: day(0), hrv: 50 }])).status.value).toBeNull()
    const empty = await read([])
    expect(empty.latest.value).toBeNull()
    expect(empty.isFromToday.value).toBe(false)
  })
})

describe('useRecoveryReading with gaps and seconds', () => {
  let scope: ReturnType<typeof effectScope>
  beforeEach(() => (scope = effectScope()))
  afterEach(() => scope.stop())

  async function read(wellness: any[], baselineDays: number) {
    const { useRecoveryReading } = await import('../../../app/composables/useRecoveryReading')
    return scope.run(() => useRecoveryReading(() => ({ wellness, baselineDays, deviations: 1 })))!
  }

  // HRV every second day: a longer period on screen must not reach further back than the window
  const everySecondDay = Array.from({ length: 15 }, (_, index) => ({
    date: day(index * 2),
    hrv: index ? 70 : 40
  }))

  it('keeps the short baseline through two missed nights', async () => {
    const reading = await read(baseline(0).slice(0, 5), 7)
    expect(reading.status.value).toBe('Strained')
    expect(reading.usualRhr.value).toBe(48)
    expect((await read(baseline(0).slice(0, 6), 30)).usual.value).toBeNull()
  })

  it('uses seven inclusive dates, as in the profile HRV average', async () => {
    const history = Array.from({ length: 8 }, (_, ago) => ({
      date: day(ago),
      hrv: ago === 7 ? 120 : 60,
      restingHr: ago === 7 ? 80 : 50
    }))
    const reading = await read(history, 7)
    expect(reading.hrvWindow.value).toHaveLength(7)
    expect(reading.usual.value?.mean).toBe(60)
    expect(reading.usualRhr.value).toBe(50)
  })

  it('counts the readings of the calendar window, whatever else is loaded', async () => {
    const reading = await read(everySecondDay, 7)
    expect(reading.hrvWindow.value).toHaveLength(4)
    expect(reading.status.value).toBeNull()

    const inWindowOnly = await read(everySecondDay.slice(0, 4), 7)
    expect(inWindowOnly.status.value).toBeNull()
  })

  it('shows sleep that is stored in seconds only', async () => {
    const reading = await read([{ date: day(0), sleepSecs: 27000, sleepHours: null }], 30)
    expect(reading.latest.value.sleepHours).toBe(7.5)
  })
})
