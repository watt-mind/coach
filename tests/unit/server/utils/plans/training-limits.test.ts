import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  generatedWeekLimits,
  loadRecentTraining,
  weeksAhead
} from '../../../../../server/utils/plans/training-limits'

const { findMany, findFirst } = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({ prisma: { workout: { findMany, findFirst } } }))

const now = new Date('2026-03-16T12:00:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000)
const recorded = (type: string, days: number, minutes: number, tss: number | null = null) => ({
  type,
  date: daysAgo(days),
  durationSec: minutes * 60,
  tss
})

describe('loadRecentTraining', () => {
  beforeEach(() => {
    findFirst.mockResolvedValue({ date: daysAgo(400) })
  })

  it('knows nothing without a recording', async () => {
    findMany.mockResolvedValue([])
    expect(await loadRecentTraining('user-1', now)).toBeNull()
  })

  it('averages four weeks and looks six weeks back for the longest run', async () => {
    findMany.mockResolvedValue([
      recorded('Ride', 3, 240, 200),
      recorded('TrailRun', 10, 80, 100),
      recorded('Run', 35, 110, 120),
      recorded('Walk', 2, 300)
    ])
    expect(await loadRecentTraining('user-1', now)).toEqual({
      weeklyMinutes: 80,
      weeklyTss: 75,
      longestRunMinutes: 110
    })
  })

  it('averages over the days since the first recording', async () => {
    findFirst.mockResolvedValue({ date: daysAgo(14) })
    findMany.mockResolvedValue([recorded('Ride', 13, 300, 200), recorded('Ride', 3, 300, 200)])
    expect(await loadRecentTraining('user-1', now)).toMatchObject({
      weeklyMinutes: 300,
      weeklyTss: 200
    })
  })
})

describe('generatedWeekLimits', () => {
  const recent = { weeklyMinutes: 300, weeklyTss: 300, longestRunMinutes: 90 }

  it('leaves athletes without a recording as they are', () => {
    expect(generatedWeekLimits(null, { weeksAhead: 1, hasPlanTargets: false })).toEqual({})
  })

  it('only limits the runs of a week with targets', () => {
    expect(generatedWeekLimits(recent, { weeksAhead: 3, hasPlanTargets: true })).toEqual({
      maxRunMinutes: 135
    })
  })

  it('limits a week without targets', () => {
    expect(generatedWeekLimits(recent, { weeksAhead: 1, hasPlanTargets: false })).toEqual({
      maxRunMinutes: 105,
      maxMinutes: 360,
      maxTss: 360
    })
  })

  it('grows with a period longer than a week', () => {
    const options = { weeksAhead: 1, hasPlanTargets: false, days: 14 }
    expect(generatedWeekLimits(recent, options)).toMatchObject({ maxMinutes: 720, maxTss: 720 })
  })

  it('always allows four hours and a run of an hour', () => {
    const little = { weeklyMinutes: 20, weeklyTss: 10, longestRunMinutes: 0 }
    expect(generatedWeekLimits(little, { weeksAhead: 1, hasPlanTargets: false })).toEqual({
      maxRunMinutes: 60,
      maxMinutes: 240,
      maxTss: 300
    })
  })
})

it('counts the running week and the next seven days as the first', () => {
  const monday = new Date('2026-03-16T00:00:00Z')
  expect(weeksAhead(monday, new Date('2026-03-15T00:00:00Z'))).toBe(1)
  expect(weeksAhead(monday, new Date('2026-03-22T00:00:00Z'))).toBe(1)
  expect(weeksAhead(monday, new Date('2026-03-29T00:00:00Z'))).toBe(2)
})
