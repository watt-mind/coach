import { describe, it, expect } from 'vitest'
import {
  countLoadingWeeks,
  baseWeeklyVolumeMinutes,
  calculateWeekTargets,
  deriveBaseVolumeMinutesFromWeeks,
  isAddedWeekRecovery,
  isRecoveryWeek,
  rhythmWeeksBefore,
  computeRampBaseMinutes,
  applyRampCap,
  scaleTssTargetToVolume,
  recalculateUpcomingWeeks,
  retargetWeeks,
  DEFAULT_WEEKLY_VOLUME_MINUTES,
  RECOVERY_WEEK_FACTOR,
  RAMP_FLOOR_MINUTES
} from '../../../../../server/utils/plans/week-targets'

describe('baseWeeklyVolumeMinutes', () => {
  it('prefers explicit volumeHours over the preference bucket', () => {
    expect(baseWeeklyVolumeMinutes(8, 'LOW')).toBe(480)
    expect(baseWeeklyVolumeMinutes(3.5)).toBe(210)
  })

  it('maps preference buckets and falls back to MID default', () => {
    expect(baseWeeklyVolumeMinutes(null, 'LOW')).toBe(240)
    expect(baseWeeklyVolumeMinutes(null, 'HIGH')).toBe(600)
    expect(baseWeeklyVolumeMinutes(null, 'MID')).toBe(DEFAULT_WEEKLY_VOLUME_MINUTES)
    expect(baseWeeklyVolumeMinutes()).toBe(DEFAULT_WEEKLY_VOLUME_MINUTES)
  })
})

describe('deriveBaseVolumeMinutesFromWeeks', () => {
  it('returns the max non-recovery target (the loading volume)', () => {
    expect(
      deriveBaseVolumeMinutesFromWeeks([
        { volumeTargetMinutes: 480, isRecovery: false },
        { volumeTargetMinutes: 288, isRecovery: true },
        { volumeTargetMinutes: 450, isRecovery: false }
      ])
    ).toBe(480)
  })

  it('returns null when no usable weeks exist', () => {
    expect(deriveBaseVolumeMinutesFromWeeks([])).toBeNull()
    expect(
      deriveBaseVolumeMinutesFromWeeks([
        { volumeTargetMinutes: 0 },
        { isRecovery: true, volumeTargetMinutes: 200 }
      ])
    ).toBeNull()
  })
})

it('takes no reduced taper week for the volume of a plan that stores one (CW-1516)', () => {
  const today = new Date('2027-01-04')
  const week = (blockType: string, volumeTargetMinutes: number) => ({
    blockType,
    volumeTargetMinutes,
    endDate: new Date('2027-01-10')
  })
  const chosen = { volumeMinutes: 600, today }
  expect(deriveBaseVolumeMinutesFromWeeks([week('PEAK', 450)], chosen)).toBe(600)
  expect(deriveBaseVolumeMinutesFromWeeks([week('PEAK', 450), week('BUILD', 480)], chosen)).toBe(
    480
  )
})

describe('retargetWeeks (CW-1516)', () => {
  const week = (weekNumber: number, volumeTargetMinutes: number, extra = {}) => ({
    id: `week-${weekNumber}`,
    weekNumber,
    isRecovery: false,
    volumeTargetMinutes,
    tssTarget: Math.round((volumeTargetMinutes / 60) * 50),
    ...extra
  })
  const retarget = (
    weeks: ReturnType<typeof week>[],
    change: Parameters<typeof retargetWeeks>[0]['change'],
    type = 'BUILD'
  ) =>
    retargetWeeks({
      blocks: [{ id: 'block', type, durationWeeks: weeks.length, weeks }],
      chosenVolumeMinutes: 600,
      blockId: 'block',
      change
    }).map(({ id, volumeTargetMinutes, tssTarget }) => [id, volumeTargetMinutes, tssTarget])

  it('gives a block that becomes a taper the targets of one, and back', () => {
    expect(retarget([week(1, 600), week(2, 600)], { type: 'PEAK' })).toEqual([
      ['week-1', 450, 375],
      ['week-2', 300, 250]
    ])
    expect(retarget([week(1, 450), week(2, 300)], { type: 'BUILD' }, 'PEAK')).toEqual([
      ['week-1', 600, 500],
      ['week-2', 600, 500]
    ])
  })

  it('spreads a taper over its new length', () => {
    expect(retarget([week(1, 450), week(2, 300)], { durationWeeks: 4 }, 'PEAK')).toEqual([
      ['week-1', 525, 438],
      ['week-2', 450, 375]
    ])
  })

  it('keeps the steps of a ramp', () => {
    const [first, second] = retarget([week(1, 400), week(2, 440)], { type: 'PEAK' })
    expect([first![1], second![1]]).toEqual([300, 220])
  })

  it('changes nothing between phases of full volume', () => {
    expect(retarget([week(1, 600), week(2, 600)], { type: 'BASE' })).toEqual([])
  })

  it('keeps targets that the athlete typed', () => {
    const typed = [week(1, 600, { tssTarget: 420 }), week(2, 520), week(3, 0)]
    expect(retarget(typed, { type: 'PEAK' })).toEqual([])
  })

  it('reduces only the week that becomes a recovery week, and brings it back', () => {
    const recovery = (is: boolean) => ({ recovery: { weekId: 'week-1', is } })
    expect(retarget([week(1, 600), week(2, 600)], recovery(true))).toEqual([['week-1', 360, 300]])
    expect(retarget([week(1, 360, { isRecovery: true }), week(2, 600)], recovery(false))).toEqual([
      ['week-1', 600, 500]
    ])
  })
})

describe('isRecoveryWeek', () => {
  it('marks every Nth week per rhythm', () => {
    expect(isRecoveryWeek(4, 4, 'BASE')).toBe(true)
    expect(isRecoveryWeek(3, 4, 'BASE')).toBe(false)
    expect(isRecoveryWeek(3, 3, 'BUILD')).toBe(true)
  })

  it('never marks recovery inside PEAK/RACE blocks', () => {
    expect(isRecoveryWeek(4, 4, 'PEAK')).toBe(false)
    expect(isRecoveryWeek(4, 4, 'RACE')).toBe(false)
  })
})

describe('calculateWeekTargets', () => {
  it('uses the athlete volume, not the 450min default (CW-318 regression)', () => {
    const result = calculateWeekTargets({
      blockType: 'BUILD',
      weekNumber: 1,
      blockDurationWeeks: 3,
      isRecovery: false,
      baseVolumeMinutes: 480
    })
    expect(result.volumeTargetMinutes).toBe(480)
    expect(result.tssTarget).toBe(400)
  })

  it('falls back to the default when no base volume is known', () => {
    const result = calculateWeekTargets({
      blockType: 'BASE',
      weekNumber: 1,
      blockDurationWeeks: 3,
      isRecovery: false,
      baseVolumeMinutes: null
    })
    expect(result.volumeTargetMinutes).toBe(DEFAULT_WEEKLY_VOLUME_MINUTES)
  })

  it('reduces recovery weeks by the recovery factor', () => {
    const result = calculateWeekTargets({
      blockType: 'BASE',
      weekNumber: 4,
      blockDurationWeeks: 4,
      isRecovery: true,
      baseVolumeMinutes: 480
    })
    expect(result.volumeTargetMinutes).toBe(Math.round(480 * RECOVERY_WEEK_FACTOR))
  })

  it('applies the progressive taper in PEAK blocks', () => {
    const week1 = calculateWeekTargets({
      blockType: 'PEAK',
      weekNumber: 1,
      blockDurationWeeks: 2,
      isRecovery: false,
      baseVolumeMinutes: 480
    })
    const week2 = calculateWeekTargets({
      blockType: 'PEAK',
      weekNumber: 2,
      blockDurationWeeks: 2,
      isRecovery: false,
      baseVolumeMinutes: 480
    })
    expect(week1.volumeTargetMinutes).toBe(360) // 75%
    expect(week2.volumeTargetMinutes).toBe(240) // 50%
    expect(week2.volumeTargetMinutes).toBeLessThan(week1.volumeTargetMinutes)
  })
})

describe('ramp-rate cap (CW-320)', () => {
  it('bases the ramp on recent load with an absolute floor', () => {
    expect(computeRampBaseMinutes(280)).toBe(336) // 280 * 1.2
    expect(computeRampBaseMinutes(0)).toBe(RAMP_FLOOR_MINUTES)
    expect(computeRampBaseMinutes(100)).toBe(RAMP_FLOOR_MINUTES)
  })

  it('caps week 1 at the ramp base and grows the allowance per loading week', () => {
    // CW-316 prod case: athlete averaging ~280min/week requested 480min/week
    expect(applyRampCap(480, 1, 336)).toBe(336)
    expect(applyRampCap(480, 2, 336)).toBe(370) // 336 * 1.1
    expect(applyRampCap(480, 4, 336)).toBe(447)
    expect(applyRampCap(480, 5, 336)).toBe(480) // reached the requested volume
  })

  it('never raises targets above the requested volume', () => {
    expect(applyRampCap(300, 1, 600)).toBe(300)
    expect(applyRampCap(300, 10, 336)).toBe(300)
  })

  it('is a no-op when no ramp base is provided', () => {
    expect(applyRampCap(480, 1, null)).toBe(480)
  })

  it('applies the cap before recovery reduction in calculateWeekTargets', () => {
    const result = calculateWeekTargets({
      blockType: 'BASE',
      weekNumber: 4,
      blockDurationWeeks: 4,
      isRecovery: true,
      baseVolumeMinutes: 480,
      rampBaseMinutes: 336,
      loadingWeekOrdinal: 3
    })
    // capped loading volume 336 * 1.1^2 = 407, then recovery x0.6
    expect(result.volumeTargetMinutes).toBe(Math.round(407 * RECOVERY_WEEK_FACTOR))
  })

  it('leaves targets unchanged for athletes already training at the requested volume', () => {
    const result = calculateWeekTargets({
      blockType: 'BUILD',
      weekNumber: 1,
      blockDurationWeeks: 3,
      isRecovery: false,
      baseVolumeMinutes: 480,
      rampBaseMinutes: computeRampBaseMinutes(450),
      loadingWeekOrdinal: 1
    })
    expect(result.volumeTargetMinutes).toBe(480)
  })
})

describe('scaleTssTargetToVolume (CW-1196)', () => {
  it('keeps the TSS per hour of the week', () => {
    expect(scaleTssTargetToVolume({ volumeTargetMinutes: 300, tssTarget: 250 }, 600)).toBe(500)
    expect(scaleTssTargetToVolume({ volumeTargetMinutes: 600, tssTarget: 300 }, 180)).toBe(90)
  })

  it('does not carry on a target that an older change of the volume left behind (CW-1538)', () => {
    const week = { volumeTargetMinutes: 360, tssTarget: 100, updatedAt: new Date('2026-12-01') }
    expect(scaleTssTargetToVolume(week, 180)).toBe(150)
    const recent = { ...week, updatedAt: new Date('2026-12-26') }
    expect(scaleTssTargetToVolume(recent, 180)).toBe(50)
  })

  it('uses the usual TSS per hour for a week without targets', () => {
    expect(scaleTssTargetToVolume({ volumeTargetMinutes: 0, tssTarget: 0 }, 120)).toBe(100)
  })
})

describe('recalculateUpcomingWeeks (CW-1218)', () => {
  const day = (offset: number) => new Date(Date.UTC(2026, 2, 2 + offset))
  const week = (weekNumber: number, extra = {}) => ({
    id: `w${weekNumber}`,
    weekNumber,
    startDate: day((weekNumber - 1) * 7),
    endDate: day((weekNumber - 1) * 7 + 6),
    isRecovery: weekNumber === 4,
    volumeTargetMinutes: weekNumber === 4 ? 180 : 300,
    ...extra
  })
  const blocks = [
    { type: 'BASE', order: 1, durationWeeks: 4, weeks: [1, 2, 3, 4].map((n) => week(n)) }
  ]
  const today = day(9) // in week 2

  it('gives the current and coming weeks the new volume', () => {
    expect(recalculateUpcomingWeeks({ blocks, today, baseVolumeMinutes: 600 })).toEqual([
      { id: 'w2', isRecovery: false, volumeTargetMinutes: 600, tssTarget: 500 },
      { id: 'w3', isRecovery: false, volumeTargetMinutes: 600, tssTarget: 500 },
      { id: 'w4', isRecovery: true, volumeTargetMinutes: 360, tssTarget: 300 }
    ])
  })

  it('builds a higher volume up from recent training', () => {
    const volumes = recalculateUpcomingWeeks({
      blocks,
      today,
      baseVolumeMinutes: 600,
      rampBaseMinutes: 400
    }).map((w) => w.volumeTargetMinutes)
    expect(volumes.slice(0, 2)).toEqual([400, 440])
  })

  it('changes only weeks whose recovery status changes with a new rhythm', () => {
    expect(recalculateUpcomingWeeks({ blocks, today, recoveryRhythm: 3 })).toEqual([
      { id: 'w3', isRecovery: true, volumeTargetMinutes: 180, tssTarget: 150 },
      { id: 'w4', isRecovery: false, volumeTargetMinutes: 300, tssTarget: 250 }
    ])
  })

  it('keeps a new rhythm at the level the plan is building up from', () => {
    const volumes = [240, 264, 290, 174, 319, 351, 387, 232]
    const ramped = [
      {
        type: 'BASE',
        order: 1,
        durationWeeks: 8,
        weeks: volumes.map((volumeTargetMinutes, i) =>
          week(i + 1, { volumeTargetMinutes, isRecovery: (i + 1) % 4 === 0 })
        )
      }
    ]
    const changed = recalculateUpcomingWeeks({ blocks: ramped, today: day(0), recoveryRhythm: 3 })
    expect(changed.map((w) => [w.id, w.volumeTargetMinutes])).toEqual([
      ['w3', 174],
      ['w4', 290],
      ['w6', 211],
      ['w8', 387]
    ])
  })

  it('does not bring back the volume from before a break with a new rhythm', () => {
    const volumes = [600, 0, 0, 144, 240, 240]
    const plan = {
      type: 'BASE',
      order: 1,
      durationWeeks: 6,
      weeks: volumes.map((volumeTargetMinutes, i) =>
        week(i + 1, {
          volumeTargetMinutes,
          tssTarget: Math.round((volumeTargetMinutes / 60) * 50),
          isRecovery: i === 3
        })
      )
    }
    const change = (weeks: number) =>
      recalculateUpcomingWeeks({
        blocks: [{ ...plan, weeks: plan.weeks.slice(0, weeks) }],
        today: day(16),
        recoveryRhythm: 5,
        chosenVolumeMinutes: 240
      })
    const comeback = { id: 'w4', isRecovery: false, volumeTargetMinutes: 240, tssTarget: 200 }
    expect(change(6)[0]).toEqual(comeback)
    // Also as the last week, where no later one tells the volume
    expect(change(4)).toEqual([comeback])
  })

  it('does not put a recovery week right after the current one', () => {
    const inWeek3 = blocks.map((b) => ({
      ...b,
      weeks: b.weeks.map((w) => ({ ...w, isRecovery: w.weekNumber === 3 }))
    }))
    expect(
      recalculateUpcomingWeeks({ blocks: inWeek3, today: day(15), recoveryRhythm: 4 })
    ).toEqual([])
  })

  it('counts a new rhythm from the last recovery week and not from the start of the plan', () => {
    const build = {
      type: 'BUILD',
      order: 2,
      durationWeeks: 4,
      weeks: [5, 6, 7, 8].map((n) =>
        week(n, { id: `w${n}`, weekNumber: n - 4, isRecovery: n === 8 })
      )
    }
    // In week 6, with a recovery week in week 4
    const changed = recalculateUpcomingWeeks({
      blocks: [...blocks, build],
      today: day(36),
      recoveryRhythm: 3
    })
    expect(changed.map((w) => [w.id, w.isRecovery])).toEqual([
      ['w7', true],
      ['w8', false]
    ])
  })

  it('leaves targets alone when neither changes', () => {
    expect(recalculateUpcomingWeeks({ blocks, today })).toEqual([])
  })
})

describe('deriveBaseVolumeMinutesFromWeeks with a chosen volume (CW-1218)', () => {
  const today = new Date('2026-03-04T00:00:00Z')
  const endDate = new Date('2026-03-08T00:00:00Z')
  const weeks = [
    { volumeTargetMinutes: 290, endDate },
    { volumeTargetMinutes: 174, endDate, isRecovery: true }
  ]
  const derive = (from: any[], volumeMinutes: number) =>
    deriveBaseVolumeMinutesFromWeeks(from, { volumeMinutes, today })

  it('is lowered by it but does not jump up to it', () => {
    expect(derive(weeks, 200)).toBe(200)
    expect(derive(weeks, 600)).toBe(290)
    expect(derive([], 600)).toBe(600)
  })

  it('ignores the higher targets of weeks that are over', () => {
    const past = { volumeTargetMinutes: 600, endDate: new Date('2026-03-01T00:00:00Z') }
    expect(derive([past, ...weeks], 480)).toBe(290)
    expect(derive([past], 480)).toBe(480)
  })
})

describe('rhythmWeeksBefore', () => {
  const blocks = [
    { type: 'BASE', order: 1, durationWeeks: 8 },
    { type: 'BUILD', order: 2, durationWeeks: 6 },
    { type: 'PEAK', order: 3, durationWeeks: 2 },
    { type: 'BASE', order: 4, durationWeeks: 4 }
  ]

  it('runs the recovery rhythm on across loading blocks', () => {
    const offset = rhythmWeeksBefore(blocks, 2)
    expect(offset).toBe(8)
    const recovery = [1, 2, 3, 4, 5, 6].filter((week) => isRecoveryWeek(offset + week, 3, 'BUILD'))
    expect(recovery.map((week) => offset + week)).toEqual([9, 12])
  })

  it('starts the rhythm again after a taper', () => {
    expect(rhythmWeeksBefore(blocks, 4)).toBe(0)
  })
})

describe('isAddedWeekRecovery', () => {
  const weeks = (pattern: string, blockType = 'BASE') =>
    [...pattern].map((w) => ({ isRecovery: w === 'R', blockType }))
  const added = (before: ReturnType<typeof weeks>, next?: { isRecovery: boolean }) =>
    isAddedWeekRecovery({
      before,
      next: next && { ...next, blockType: 'BUILD' },
      recoveryRhythm: 4,
      blockType: 'BUILD'
    })

  it('counts from the last stored recovery week', () => {
    expect(added(weeks('LLLRLLL'))).toBe(true)
    // The 8th week of the plan, right after a recovery week
    expect(added(weeks('LLLLLLR'))).toBe(false)
  })

  it('starts again after a race', () => {
    expect(added([...weeks('LLL'), ...weeks('LL', 'PEAK'), ...weeks('LL')])).toBe(false)
  })

  it('leaves the recovery to a stored week that follows', () => {
    expect(added(weeks('LLL'), { isRecovery: true })).toBe(false)
    expect(added(weeks('LLL'), { isRecovery: false })).toBe(true)
  })
})

describe('countLoadingWeeks', () => {
  it('leaves out a week set to 0 hours', () => {
    const week = (volumeTargetMinutes: number, tssTarget: number) => ({
      isRecovery: false,
      volumeTargetMinutes,
      tssTarget,
      startDate: new Date('2026-01-05'),
      endDate: new Date('2026-01-11')
    })
    const today = new Date('2026-01-05')
    expect(countLoadingWeeks([week(0, 0), week(300, 250)], today, new Date('2026-02-01'))).toBe(1)
  })
})

describe('retargetWeeks there and back (CW-1516)', () => {
  it('gives a week the targets it had before', () => {
    const blockOf = (type: string, isRecovery: boolean, volumeTargetMinutes: number) => ({
      id: 'block',
      type,
      durationWeeks: 1,
      weeks: [
        {
          id: 'week',
          weekNumber: 1,
          isRecovery,
          volumeTargetMinutes,
          tssTarget: Math.round((volumeTargetMinutes / 60) * 50)
        }
      ]
    })
    const change = (block: ReturnType<typeof blockOf>, type: string) =>
      retargetWeeks({
        blocks: [block],
        chosenVolumeMinutes: 301,
        blockId: 'block',
        change: { type }
      })
    const [peak] = change(blockOf('BASE', true, 181), 'PEAK')
    const [base] = change(blockOf('PEAK', true, peak!.volumeTargetMinutes), 'BASE')
    expect(base!.volumeTargetMinutes).toBe(181)
  })
})
