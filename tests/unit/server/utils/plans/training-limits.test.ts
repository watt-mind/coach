import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  easeAfterBreak,
  generatedWeekLimits,
  loadRecentTraining,
  weeksAhead
} from '../../../../../server/utils/plans/training-limits'

const { findMany, findFirst, findPlanned } = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  findPlanned: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany, findFirst }, plannedWorkout: { findMany: findPlanned } }
}))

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
    findPlanned.mockResolvedValue([])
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

describe('a break in training', () => {
  /** The minutes of the last weeks, the latest first. */
  const comebackAfter = async (...weeks: number[]) => {
    findMany.mockResolvedValue(
      weeks.flatMap((minutes, week) =>
        minutes ? [recorded('Ride', week * 7 + 3, minutes, minutes)] : []
      )
    )
    return (await loadRecentTraining('user-1', now))?.comeback
  }

  beforeEach(() => {
    findFirst.mockResolvedValue({ date: daysAgo(400) })
    findPlanned.mockResolvedValue([])
  })

  it.each([
    ['steady training', [300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300]],
    ['a recovery week every month', [180, 330, 315, 300, 180, 330, 315, 300, 180, 330, 315, 300]],
    ['one week off', [300, 0, 300, 300, 300, 300, 300]],
    ['the first weeks of an athlete', [300, 200, 100]],
    ['a start after a few single sessions', [200, 100, 0, 0, 60, 0, 90]]
  ])('sees none in %s', async (_, weeks) => {
    expect(await comebackAfter(...weeks)).toBeUndefined()
  })

  it.each([
    [2, 1, [360, 468, 600]],
    [5, 1, [240, 312, 406, 528, 600]],
    [11, 1, [240, 312, 406, 528, 600]],
    // Three quarters of the plan is what these athletes always do.
    [2, 0.75, [360, 468, 600]],
    [4, 0.75, [320, 416, 600]]
  ])('leads back in steps after %i weeks off, doing %f of the plan', async (off, share, steps) => {
    const weeks = [...Array(off).fill(0), ...Array(26 - off).fill(600 * share)]
    const targets: number[] = []
    while (targets.at(-1) !== 600 && targets.length < 10) {
      const comeback = await comebackAfter(...weeks)
      const eased = easeAfterBreak(
        { volumeTargetMinutes: 600 },
        { weeklyMinutes: 0, weeklyTss: 0, longestRunMinutes: 0, comeback },
        { weeksAhead: 1 }
      )
      targets.push(eased?.volumeTargetMinutes ?? 600)
      weeks.unshift(targets.at(-1)! * share)
      weeks.pop()
    }
    expect(targets).toEqual(steps)
  })

  it('knows nothing when the last recording is older than twelve weeks', async () => {
    findMany.mockResolvedValue([recorded('Ride', 90, 300, 200)])
    expect(await loadRecentTraining('user-1', now)).toBeNull()
  })

  it('counts sessions that were ticked off without a recording', async () => {
    findPlanned.mockResolvedValue([
      { date: daysAgo(3), durationSec: 5 * 3600 },
      { date: daysAgo(10), durationSec: 5 * 3600 }
    ])
    expect(await comebackAfter(0, 0, 300, 300, 300, 300)).toBeUndefined()
  })

  it('takes no walk without a load for training, but starts like a new plan, which counts it', async () => {
    findMany.mockResolvedValue([
      ...[0, 1, 2, 3].map((week) => recorded('Walk', week * 7 + 3, 300)),
      ...[2, 3, 4, 5].map((week) => recorded('Ride', week * 7 + 3, 300))
    ])
    expect((await loadRecentTraining('user-1', now))!.comeback!.minutes).toBe(540)
  })

  it('looks six weeks back for the longest run, also when it knows older ones', async () => {
    findMany.mockResolvedValue([recorded('Run', 50, 180, 200), recorded('Run', 40, 90, 100)])
    expect(await loadRecentTraining('user-1', now)).toMatchObject({ longestRunMinutes: 90 })
  })
})

describe('easeAfterBreak', () => {
  const recent = {
    weeklyMinutes: 0,
    weeklyTss: 0,
    longestRunMinutes: 0,
    comeback: { minutes: 300, usualMinutes: 600 }
  }
  const target = { volumeTargetMinutes: 600, tssTarget: 500 }

  it('leaves the targets alone without a break, and those that are low enough', () => {
    const { comeback: _, ...steady } = recent
    expect(easeAfterBreak(target, steady, { weeksAhead: 1 })).toBeNull()
    expect(easeAfterBreak(target, null, { weeksAhead: 1 })).toBeNull()
    expect(easeAfterBreak({ volumeTargetMinutes: 320 }, recent, { weeksAhead: 1 })).toBeNull()
    expect(easeAfterBreak({ volumeTargetMinutes: 0 }, recent, { weeksAhead: 1 })).toBeNull()
  })

  it('lowers time and load alike, and builds up from week to week', () => {
    const minutes = [1, 2, 3, 4].map(
      (weeksAhead) => easeAfterBreak(target, recent, { weeksAhead })?.volumeTargetMinutes
    )
    expect(minutes).toEqual([300, 390, 507, undefined])
    expect(easeAfterBreak(target, recent, { weeksAhead: 1 })!.tssTarget).toBe(250)
  })

  it('works for part of a week and for a target of load alone', () => {
    const part = { volumeTargetMinutes: 300, tssTarget: null }
    expect(easeAfterBreak(part, recent, { weeksAhead: 1, days: 3 })).toEqual({
      volumeTargetMinutes: 150,
      tssTarget: null
    })
    expect(easeAfterBreak({ tssTarget: 500 }, recent, { weeksAhead: 1 })).toEqual({
      volumeTargetMinutes: null,
      tssTarget: 250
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
