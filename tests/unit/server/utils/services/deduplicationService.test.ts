import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import {
  DEDUPLICATE_WORKOUT_SELECT,
  deduplicationService,
  MERGED_VALUE_FIELDS
} from '../../../../../server/utils/services/deduplicationService'
import * as linking from '../../../../../server/utils/planned-workout-linking'
import { correctCopiedLoad } from '../../../../../server/utils/merge-record'
import { prisma } from '../../../../../server/utils/db'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { getUserTimezone } from '../../../../../server/utils/date'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      findMany: vi.fn()
    },
    workout: {
      findFirst: vi.fn(),
      findMany: vi.fn()
    },
    planAdherence: { deleteMany: vi.fn() },
    $transaction: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { markAnalysisOutdated: vi.fn(), announceUpdate: vi.fn() }
}))

vi.mock('../../../../../server/utils/date', () => ({
  formatUserDate: vi.fn((date: Date, _timezone: string, format: string) =>
    format === 'yyyy-MM-dd' ? date.toISOString().split('T')[0] : date.toISOString()
  ),
  getUserTimezone: vi.fn()
}))

const { normalizeTSS } = vi.hoisted(() => ({ normalizeTSS: vi.fn() }))
vi.mock('../../../../../server/utils/normalize-tss', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  normalizeTSS
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: {
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

describe('deduplicationService.areDuplicates', () => {
  it.each([
    ['a run after a walk', 'Run', '08:04:00', false],
    ['the same activity with another sport', 'Run', '08:01:00', true],
    ['the same sport', 'Hike', '08:04:00', true]
  ])('compares a walk with %s of another source', (_name, type, time, expected) => {
    const workout = (source: string, type: string, time: string) => ({
      id: source,
      source,
      externalId: source,
      title: `${type} title`,
      type,
      durationSec: 240,
      date: new Date(`2026-05-03T${time}Z`)
    })
    expect(
      deduplicationService.areDuplicates(
        workout('intervals', 'Walk', '08:00:00'),
        workout('strava', type, time)
      )
    ).toBe(expected)
  })

  it.each([
    ['two rides of clearly different distances back to back', '08:05:00', 2500, 'strava', false],
    ['the same distance after a clock that is wrong', '08:05:00', 2060, 'strava', true],
    ['a distance that differs during the first ride', '08:03:00', 2500, 'strava', true],
    ['a missing distance', '08:05:00', null, 'strava', true],
    ['an entry logged by hand', '08:05:00', 2500, 'manual', true]
  ])('compares short rides: %s', (_name, time, distanceMeters, source, expected) => {
    const first = {
      id: 'a',
      source: 'intervals',
      externalId: 'a',
      type: 'Ride',
      durationSec: 240,
      distanceMeters: 2000,
      date: new Date('2026-05-03T08:00:00Z')
    }
    const second = {
      ...first,
      id: 'b',
      source,
      externalId: 'b',
      distanceMeters,
      date: new Date(`2026-05-03T${time}Z`)
    }
    expect(deduplicationService.areDuplicates(first, second)).toBe(expected)
    expect(deduplicationService.areDuplicates(second, first)).toBe(expected)
  })

  it.each([
    ['WeightTraining', 'VirtualRide', 28, false],
    ['Walk', 'Run', 28, false],
    ['Yoga', 'Swimming', 20, false],
    // One activity under the names of two providers
    ['WeightTraining', 'VirtualRide', 3, true],
    ['VirtualRide', 'INDOOR_CYCLING', 28, true],
    ['Spinning', 'Ride', 28, true],
    ['Workout', 'Ride', 28, true],
    ['Other', 'Run', 28, true],
    ['Triathlon', 'Run', 28, true],
    ['MultiSport', 'Ride', 28, true],
    ['Brick', 'Run', 28, true]
  ])('compares %s and %s that start %i minutes apart', (type1, type2, minute, expected) => {
    const workout = (source: string, type: string, start: number) => ({
      id: source,
      source,
      externalId: source,
      title: source,
      type,
      durationSec: 1800,
      date: new Date(Date.UTC(2026, 4, 3, 18, start)),
      isDuplicate: false,
      duplicateOf: null
    })
    const rows = [workout('garmin', type1, 0), workout('strava', type2, minute)]
    expect(deduplicationService.areDuplicates(rows[0], rows[1])).toBe(expected)
    expect(deduplicationService.areDuplicates(rows[1], rows[0])).toBe(expected)
    expect(deduplicationService.findDuplicateGroups(rows)).toHaveLength(expected ? 1 : 0)
  })

  it('does not bring two sports together through a recording that names none', () => {
    const workout = (source: string, type: string, minute: number) => ({
      id: source,
      source,
      externalId: source,
      title: source,
      type,
      durationSec: 1800,
      date: new Date(Date.UTC(2026, 4, 3, 18, minute)),
      isDuplicate: false,
      duplicateOf: null
    })
    const rows = [
      workout('whoop', 'Activity', 29),
      workout('garmin', 'WeightTraining', 0),
      workout('strava', 'VirtualRide', 28)
    ]
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [2, 0, 1]
    ]) {
      const groups = deduplicationService.findDuplicateGroups(order.map((i) => rows[i]!))
      expect(groups.map((group) => group.workouts.map(({ id }) => id).sort())).toEqual([
        ['strava', 'whoop']
      ])
    }
  })

  it('leaves a copy hidden that would count as another activity now', () => {
    const ride = (id: string, source: string, minute: number, distanceMeters: number) => ({
      id,
      source,
      externalId: id,
      type: 'Ride',
      durationSec: 240,
      distanceMeters,
      date: new Date(Date.UTC(2026, 4, 3, 8, minute)),
      isDuplicate: false,
      duplicateOf: null as string | null
    })
    const hidden = (copy: ReturnType<typeof ride>) => ({
      ...copy,
      isDuplicate: true,
      duplicateOf: 'shown'
    })
    const shown = ride('shown', 'intervals', 0, 2000)
    const groups = deduplicationService.findDuplicateGroups([
      shown,
      hidden(ride('other', 'strava', 5, 2500)),
      hidden(ride('other-copy', 'garmin', 5, 2500))
    ])
    for (const { bestWorkoutId, keepWinnerHidden, toShow } of groups) {
      expect(bestWorkoutId === 'shown' || keepWinnerHidden).toBe(true)
      expect(toShow ?? []).toEqual([])
    }
  })

  describe('sessions of one FIT file', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 4, 3, 8, minute))
    const session = (n: number, type: string, minute: number, minutes: number) => ({
      id: `fit-${n}`,
      source: 'fit_file',
      externalId: n === 1 ? 'tri.fit' : `tri.fit_session_${n}`,
      title: 'tri',
      type,
      date: at(minute),
      durationSec: minutes * 60
    })
    const bike = session(1, 'Ride', 0, 25)
    const run = session(2, 'Run', 26, 22)

    it('never match each other', () => {
      expect(deduplicationService.areDuplicates(bike, run)).toBe(false)
      expect(
        deduplicationService.areDuplicates(session(1, 'Swim', 0, 8), session(2, 'Ride', 9, 20))
      ).toBe(false)
      expect(
        deduplicationService.areDuplicates(bike, { ...bike, id: 'other', externalId: 'other.fit' })
      ).toBe(true)
    })

    it('never match each other in a file of Wahoo', () => {
      const parts = [session(1, 'Ride', 0, 25), session(2, 'Ride', 3, 25)]
      const [first, second] = parts.map((part) => ({ ...part, source: 'wahoo' }))
      expect(deduplicationService.areDuplicates(first, second)).toBe(false)
    })

    const permutations = (items: any[]): any[][] =>
      items.length < 2
        ? [items]
        : items.flatMap((item, i) =>
            permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [
              item,
              ...rest
            ])
          )
    const copyOf = (leg: any, offsetSec: number) => ({
      ...leg,
      id: `copy-${leg.id}`,
      source: 'garmin',
      externalId: `garmin-${leg.id}`,
      date: new Date(leg.date.getTime() + offsetSec * 1000)
    })
    const groupsOf = (workouts: any[]) =>
      deduplicationService
        .findDuplicateGroups(workouts)
        .map((group) => group.workouts.map((w) => w.id).sort())
        .sort()

    it.each([-5, 0, 5])('pair only with their own copy in any order (%s s apart)', (offset) => {
      const brick = [bike, run]
      for (const order of permutations([...brick, copyOf(bike, offset)])) {
        expect(groupsOf(order)).toEqual([['copy-fit-1', 'fit-1']])
      }
      for (const order of permutations([...brick, ...brick.map((leg) => copyOf(leg, offset))])) {
        expect(groupsOf(order)).toEqual([
          ['copy-fit-1', 'fit-1'],
          ['copy-fit-2', 'fit-2']
        ])
      }
    })

    it('keep two legs of the same sport apart', () => {
      const legs = [session(1, 'Run', 0, 8), session(2, 'Ride', 9, 12), session(3, 'Run', 22, 8)]
      for (const order of permutations([...legs, ...legs.map((leg) => copyOf(leg, 5))])) {
        expect(groupsOf(order)).toEqual([
          ['copy-fit-1', 'fit-1'],
          ['copy-fit-2', 'fit-2'],
          ['copy-fit-3', 'fit-3']
        ])
      }
    })
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not mark same-source rides hours apart as duplicates', () => {
    const morningRide = {
      id: 'morning-ride',
      source: 'intervals',
      title: 'Velo cargo matinal',
      type: 'EBikeRide',
      date: new Date('2026-03-09T11:51:32Z'),
      durationSec: 1540
    }

    const eveningRide = {
      id: 'evening-ride',
      source: 'intervals',
      title: 'Velo cargo de fin de journee',
      type: 'EBikeRide',
      date: new Date('2026-03-09T20:55:20Z'),
      durationSec: 1434
    }

    expect(deduplicationService.areDuplicates(morningRide, eveningRide)).toBe(false)
  })

  it('allows a small cross-source timezone offset when titles or durations strongly match', () => {
    const stravaWorkout = {
      id: 'strava-ride',
      source: 'strava',
      title: 'Morning commute',
      type: 'Ride',
      date: new Date('2026-03-09T06:00:00Z'),
      durationSec: 3600
    }

    const withingsWorkout = {
      id: 'withings-ride',
      source: 'withings',
      title: 'Morning commute',
      type: 'EBikeRide',
      date: new Date('2026-03-09T08:00:00Z'),
      durationSec: 3660
    }

    expect(deduplicationService.areDuplicates(stravaWorkout, withingsWorkout)).toBe(true)
  })

  it('does not use type alone for cross-source timezone-shift matches', () => {
    const rideA = {
      id: 'ride-a',
      source: 'strava',
      title: 'Morning commute',
      type: 'Ride',
      date: new Date('2026-03-09T06:00:00Z'),
      durationSec: 3600
    }

    const rideB = {
      id: 'ride-b',
      source: 'withings',
      title: 'Evening social spin',
      type: 'Ride',
      date: new Date('2026-03-09T08:00:00Z'),
      durationSec: 5100
    }

    expect(deduplicationService.areDuplicates(rideA, rideB)).toBe(false)
  })

  it('correctly matches localized russian titles and activity types across integrations', () => {
    const intervalsWorkout = {
      id: 'intervals-1',
      source: 'intervals',
      title: 'Зальный велоспорт',
      type: 'VirtualRide',
      date: new Date('2026-03-09T10:00:00Z'),
      durationSec: 3600
    }

    const garminWorkout = {
      id: 'garmin-1',
      source: 'garmin',
      title: 'Зальный велоспорт',
      type: 'INDOOR_CYCLING',
      date: new Date('2026-03-09T10:02:00Z'),
      durationSec: 3580
    }

    expect(deduplicationService.areDuplicates(intervalsWorkout, garminWorkout)).toBe(true)
  })

  it('matches activities with strict duration match when start times are close even if titles differ', () => {
    const intervalsWorkout = {
      id: 'intervals-2',
      source: 'intervals',
      title: '20x3 (90%) и ускор',
      type: 'Ride',
      date: new Date('2026-03-10T14:30:00Z'),
      durationSec: 5400
    }

    const stravaWorkout = {
      id: 'strava-2',
      source: 'strava',
      title: 'Afternoon Ride',
      type: 'Cycling',
      date: new Date('2026-03-10T14:31:00Z'),
      durationSec: 5410
    }

    expect(deduplicationService.areDuplicates(intervalsWorkout, stravaWorkout)).toBe(true)
  })

  it('needs a compatible sport before matching a manual workout (CW-1116)', () => {
    const imported = {
      source: 'garmin',
      title: 'Lunch Run',
      type: 'Run',
      date: '2026-03-01T12:10:00Z',
      durationSec: 3600
    }
    const manual = {
      source: 'manual',
      title: 'Gym',
      type: 'WeightTraining',
      date: '2026-03-01T12:00:00Z',
      durationSec: 3600
    }

    expect(deduplicationService.areDuplicates(manual, imported)).toBe(false)
    expect(deduplicationService.areDuplicates(imported, manual)).toBe(false)
    expect(deduplicationService.areDuplicates({ ...manual, type: 'Run' }, imported)).toBe(true)
  })
})

describe('deduplicationService with separate recordings of one source (CW-1181)', () => {
  const piece = (id: string, source: string, time: string, durationSec: number, extra = {}) => ({
    id,
    source,
    externalId: `${source}-${id}`,
    title: 'Rowing',
    type: 'Rowing',
    date: new Date(`2026-12-20T${time}Z`),
    durationSec,
    isDuplicate: false,
    duplicateOf: null,
    ...extra
  })
  const first = piece('a', 'garmin', '14:20:00', 570)
  const second = piece('b', 'garmin', '14:33:00', 447)
  const permutations = (items: any[]): any[][] =>
    items.length < 2
      ? [items]
      : items.flatMap((item, i) =>
          permutations(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest])
        )
  const groupsOf = (workouts: any[]) =>
    deduplicationService
      .findDuplicateGroups(workouts)
      .map((group) => group.workouts.map((w) => w.id).sort())
      .sort()
  const expectGroups = (workouts: any[], expected: string[][]) => {
    for (const order of permutations(workouts)) expect(groupsOf(order)).toEqual(expected)
  }

  it('keeps two pieces apart that do not overlap', () => {
    expect(deduplicationService.areDuplicates(first, second)).toBe(false)
    expectGroups([first, second], [])
  })

  it('groups a copy from another provider with its own piece only', () => {
    expectGroups([first, second, piece('copy', 'strava', '14:20:04', 575)], [['a', 'copy']])
    expectGroups([first, second, piece('copy', 'strava', '14:32:55', 447)], [['b', 'copy']])
    // An hour off, and the piece an hour later is another one.
    const later = piece('b', 'garmin', '15:20:00', 570)
    expectGroups([first, later, piece('copy', 'strava', '15:20:00', 570)], [['b', 'copy']])
  })

  it('does not join copies of different pieces from different providers', () => {
    const copies = [
      piece('copy-a', 'strava', '14:20:04', 575),
      piece('copy-b', 'intervals', '14:33:02', 447)
    ]
    expectGroups(
      [first, second, ...copies],
      [
        ['a', 'copy-a'],
        ['b', 'copy-b']
      ]
    )
  })

  it('still matches overlapping recordings and unknown durations', () => {
    const upload = piece('a2', 'garmin', '14:25:00', 570)
    expect(deduplicationService.areDuplicates(first, upload)).toBe(true)
    const [unknown, short] = [
      { ...first, durationSec: 0 },
      { ...second, durationSec: 240 }
    ]
    expect(deduplicationService.areDuplicates(unknown, short)).toBe(true)
    const sameId = { ...second, externalId: first.externalId }
    expect(deduplicationService.areDuplicates(first, sameId)).toBe(true)
  })
})

describe('deduplicationService with two visible workouts that have copies (CW-1389)', () => {
  const hike = (id: string, source: string, second: number, extra = {}) => ({
    id,
    source,
    externalId: id,
    title: `Hike ${id}`,
    type: 'Hike',
    durationSec: 8000,
    date: new Date(Date.UTC(2026, 4, 3, 8, 0, second)),
    isDuplicate: false,
    duplicateOf: null,
    ...extra
  })
  const upload = hike('upload', 'fit_file', 0, { averageHr: 120 })
  const garmin = hike('garmin', 'garmin', 4)
  // Resembles the upload by its title, and the Garmin workout not at all
  const copy = hike('copy', 'fit_file', 10, {
    title: 'Hike upload',
    type: 'Run',
    durationSec: 7000,
    isDuplicate: true,
    duplicateOf: 'upload'
  })
  const merge = (rows: any[]) => {
    const groups = deduplicationService.findDuplicateGroups(rows)
    return rows.map((w) => {
      const group = groups.find((g) => g.workouts.some(({ id }) => id === w.id))
      const isHidden = Boolean(group?.toDelete.includes(w.id))
      if (!group || (group.keepWinnerHidden && !isHidden)) return w
      return { ...w, isDuplicate: isHidden, duplicateOf: isHidden ? group.bestWorkoutId : null }
    })
  }

  it.each([
    ['first', [copy, garmin, upload]],
    ['last', [garmin, upload, copy]]
  ])('merges them when a copy that resembles only one of them comes %s', (_name, rows) => {
    expect(deduplicationService.areDuplicates(copy, upload)).toBe(true)
    expect(deduplicationService.areDuplicates(copy, garmin)).toBe(false)

    const merged = merge(rows)
    expect(merged.filter((w) => !w.isDuplicate)).toHaveLength(1)
    expect(deduplicationService.findDuplicateGroups(merged)).toEqual([])
  })

  it('leaves those from before a given date as they are', () => {
    const rows = [copy, garmin, upload]
    const find = (compareAgainSince: Date) =>
      deduplicationService.findDuplicateGroups(rows, { compareAgainSince })
    expect(find(new Date(Date.UTC(2026, 4, 1)))).toHaveLength(1)
    expect(find(new Date(Date.UTC(2026, 4, 4)))).toEqual([])
  })

  it('comes to rest when the visible workouts and a copy each resemble only some others', () => {
    const walk = (
      id: string,
      time: string,
      durationSec: number,
      sizes: number[],
      extra: object
    ) => ({
      ...hike(id, id, 0),
      type: 'Walk',
      date: new Date(`2026-05-03T${time}Z`),
      durationSec,
      streams: [{ id }],
      recording: { time: 3000, heartRate: sizes[0], power: sizes[1], track: sizes[2] },
      ...extra
    })
    const rows = [
      walk('wahoo', '09:00:04', 8029, [500, 3000, 3000], {
        isDuplicate: true,
        duplicateOf: 'strava'
      }),
      walk('intervals', '08:01:00', 7226, [0, 0, 0], { distanceMeters: 24087, averageWatts: 200 }),
      walk('strava', '08:00:00', 8029, [3000, 0, 3000], { distanceMeters: 24087, calories: 300 })
    ]
    let merged = rows as any[]
    for (let run = 0; run < 3; run++) merged = merge(merged)
    expect(deduplicationService.findDuplicateGroups(merged)).toEqual([])
  })

  it('waits for the new links before it compares what a hidden winner brings together', () => {
    // The athlete separated `other` from `loner`. `best`, a hidden copy of `main`, takes over `loner`.
    const hidden = (id: string, duplicateOf: string, extra: object) =>
      hike(id, 'fit_file', 0, { isDuplicate: true, duplicateOf, ...extra })
    const rows = [
      hidden('best', 'main', {
        title: 'Hike loner',
        type: 'Run',
        durationSec: 7000,
        averageHr: 120
      }),
      hidden('own', 'other', { title: 'Hike other', type: 'Swim', durationSec: 6000 }),
      hike('loner', 'fit_file', 0, { type: 'Row', durationSec: 5500, separatedFromIds: ['other'] }),
      hike('main', 'fit_file', 0, { averageHr: 120 }),
      hike('other', 'garmin', 4)
    ]
    let merged = rows as any[]
    for (let run = 0; run < 3; run++) merged = merge(merged)
    const rootOf = (id: string): string => {
      const { duplicateOf } = merged.find((w) => w.id === id)
      return duplicateOf ? rootOf(duplicateOf) : id
    }
    expect(rootOf('loner')).not.toBe(rootOf('other'))
  })

  describe.each(['first', 'last'])(
    'two separated workouts and several groups of one run (CW-1397), hidden winners %s',
    (position) => {
      const hidden = (id: string, duplicateOf: string, title: string, extra: object) =>
        hike(id, 'fit_file', 0, { isDuplicate: true, duplicateOf, title, averageHr: 120, ...extra })
      const main = hike('main', 'fit_file', 0, { averageHr: 120 })
      const other = hike('other', 'garmin', 4)
      const loner = hike('loner', 'fit_file', 0, {
        type: 'Row',
        durationSec: 5500,
        separatedFromIds: ['other']
      })
      const best = hidden('best', 'main', 'Hike loner', { type: 'Run', durationSec: 7000 })
      const rootsAfterMerges = (rows: any[]) => {
        let merged = position === 'first' ? rows : [...rows].reverse()
        for (let run = 0; run < 4; run++) merged = merge(merged)
        const rootOf = (id: string): string => {
          const { duplicateOf } = merged.find((w) => w.id === id)
          return duplicateOf ? rootOf(duplicateOf) : id
        }
        return rootOf
      }

      it('are not joined when the visible workout changes', () => {
        const rootOf = rootsAfterMerges([best, loner, main, other])
        expect(rootOf('other')).toBe(rootOf('main'))
        expect(rootOf('loner')).toBe('loner')
      })

      it('are not joined through two hidden winners and a third group', () => {
        const swim = hike('swim', 'fit_file', 0, { type: 'Swim', durationSec: 4000 })
        const second = hidden('second', 'other', 'Hike swim', {
          type: 'Yoga',
          durationSec: 5000
        })
        const rows = [best, second, { ...loner, separatedFromIds: ['swim'] }, swim, main, other]
        const rootOf = rootsAfterMerges(rows)
        expect(rootOf('other')).toBe(rootOf('main'))
        expect(rootOf('loner')).not.toBe(rootOf('swim'))
      })

      it('are not joined when a link between them moves', () => {
        const mid = hidden('mid', 'main', 'Hike other', {
          type: 'Swim',
          durationSec: 6000,
          averageHr: null
        })
        const paddle = { ...main, type: 'Kayaking', durationSec: 3000 }
        const rows = [{ ...best, duplicateOf: 'mid' }, loner, mid, paddle, other]
        const rootOf = rootsAfterMerges(rows)
        expect(rootOf('mid')).toBe('other')
        expect(rootOf('loner')).not.toBe(rootOf('other'))
      })
    }
  )

  it('keeps visible workouts apart that do not overlap', () => {
    // An hour apart, they could be one workout in a wrong time zone
    const run = hike('run', 'whoop', 0, { type: 'Run', durationSec: 3600 })
    const next = hike('next', 'wahoo', 3700, { type: 'Workout', durationSec: 3610, averageHr: 120 })
    const own = hike('own', 'fit_file', 3700, {
      title: 'Hike next',
      type: 'WeightTraining',
      durationSec: 3000,
      isDuplicate: true,
      duplicateOf: 'next'
    })
    expect(deduplicationService.areDuplicates(run, next)).toBe(true)
    const visible = merge([own, next, run]).filter((w) => !w.isDuplicate)
    expect(visible).toHaveLength(2)
  })
})

describe('deduplicationService on a sync of an account with older workouts (CW-1541)', () => {
  const since = new Date('2026-12-01T00:00:00Z')
  const row = (id: string, extra: object = {}) => ({
    id,
    source: id,
    externalId: id,
    title: id,
    type: 'Ride',
    durationSec: 3600,
    date: new Date('2026-05-03T08:00:00Z'),
    createdAt: new Date('2026-05-03T10:00:00Z'),
    isDuplicate: false,
    duplicateOf: null,
    ...extra
  })
  const sync = (rows: any[]) =>
    deduplicationService.findDuplicateGroups(rows, { compareAgainSince: since, leaveSettled: true })
  const imported = { createdAt: new Date('2026-12-20T10:00:00Z') }

  it('leaves those alone that a visible workout stands for', () => {
    const rows = [row('garmin'), row('strava')]
    expect(deduplicationService.findDuplicateGroups(rows)).toHaveLength(1)
    expect(sync(rows)).toEqual([])
    // The hidden one has more in it now
    const copy = row('garmin', { isDuplicate: true, duplicateOf: 'strava', averageHr: 120 })
    expect(deduplicationService.findDuplicateGroups([copy, row('strava')])).toHaveLength(1)
    expect(sync([copy, row('strava')])).toEqual([])
  })

  it.each([
    ['a new import of an old activity', [row('garmin'), row('strava', imported)]],
    [
      'a recent activity',
      ['garmin', 'strava'].map((id) => row(id, { date: new Date('2026-12-20T08:00:00Z') }))
    ],
    [
      'copies without a visible workout',
      [
        row('garmin', { isDuplicate: true, duplicateOf: 'deleted' }),
        row('strava', { isDuplicate: true, duplicateOf: 'deleted' })
      ]
    ]
  ])('still groups %s', (_name, rows) => {
    expect(sync(rows)).toHaveLength(1)
  })

  describe('and a multisport activity', () => {
    const leg = (id: string, type: string, time: string, durationSec: number, extra: object) =>
      row(id, { type, durationSec, date: new Date(`2026-05-03T${time}Z`), ...extra })
    const run = (rows: any[]) => {
      let merged = rows
      for (let i = 0; i < 3; i++) {
        for (const group of sync(merged)) {
          merged = merged.map((w) => {
            if (group.toDelete.includes(w.id)) {
              return { ...w, isDuplicate: true, duplicateOf: group.bestWorkoutId }
            }
            const isShown = [group.bestWorkoutId, ...(group.toShow ?? [])].includes(w.id)
            return isShown ? { ...w, isDuplicate: false, duplicateOf: null } : w
          })
        }
      }
      return merged.filter((w) => !w.isDuplicate).map((w) => w.id)
    }

    it.each(['swim', 'bike', 'run'])('shows all parts when the %s arrives late', (late) => {
      const part = (id: string, type: string, time: string, durationSec: number) =>
        leg(id, type, time, durationSec, {
          source: 'garmin',
          rawJson: { parentSummaryId: 'whole' },
          ...(id === late ? imported : { isDuplicate: true, duplicateOf: 'whole' })
        })
      const whole = leg('whole', 'Triathlon', '08:00:00', 7200, { source: 'garmin' })
      const parts = [
        part('swim', 'Swim', '08:00:00', 1200),
        part('bike', 'Ride', '08:20:00', 3600),
        part('run', 'Run', '09:20:00', 2400)
      ]
      expect(run([whole, ...parts])).toEqual(['swim', 'bike', 'run'])
    })

    it('shows all sessions of a file that is split later', () => {
      const session = (id: string, number: number, extra: object) => ({
        source: 'fit_file',
        externalId: `file_session_${number}`,
        title: id,
        ...extra
      })
      const strava = leg('strava', 'Triathlon', '08:00:00', 7200, {})
      const rows = [
        strava,
        leg('s1', 'Swim', '08:00:00', 1200, {
          ...session('s1', 1, { isDuplicate: true, duplicateOf: 'strava' })
        }),
        leg('s2', 'Ride', '08:20:00', 3600, session('s2', 2, imported)),
        leg('s3', 'Run', '09:20:00', 2400, session('s3', 3, imported))
      ]
      expect(run(rows)).toEqual(['s1', 's2', 's3'])
    })

    it('hides a part again that became visible because its file was read again', () => {
      const part = row('garmin', { rawJson: { parentSummaryId: 'whole' } })
      expect(run([part, row('strava')])).toHaveLength(1)
      const whole = row('garmin', { rawJson: { isParent: true } })
      expect(run([whole, row('strava')])).toHaveLength(1)
    })
  })

  it('keeps showing the same one of two equal copies, in any order', () => {
    const recent = { date: new Date('2026-12-20T08:00:00Z') }
    const [garmin, wahoo] = [row('a', recent), row('b', recent)]
    expect(sync([garmin, wahoo])[0]!.bestWorkoutId).toBe('a')
    expect(sync([wahoo, garmin])[0]!.bestWorkoutId).toBe('a')
    const hidden = { ...garmin, isDuplicate: true, duplicateOf: 'b' }
    expect(sync([hidden, wahoo])).toEqual([])
    expect(sync([wahoo, hidden])).toEqual([])
  })

  describe('and the athlete corrected one of them (CW-1301)', () => {
    const shown = (corrected: object, other: object, edited = ['type']) => {
      const [group] = deduplicationService.findDuplicateGroups([
        row('strava', { manuallyEditedFields: edited, ...corrected }),
        row('garmin', { averageHr: 100, averageWatts: 200, normalizedPower: 210, ...other })
      ])
      return group?.bestWorkoutId
    }

    it.each([
      ['type'],
      ['date'],
      ['durationSec'],
      ['distanceMeters'],
      ['elevationGain'],
      ['calories']
    ])('keeps showing the one with a corrected %s', (field) => {
      expect(shown({}, {}, [field])).toBe('strava')
      expect(shown({}, { isDuplicate: true, duplicateOf: 'strava' }, [field])).toBeUndefined()
    })

    it('shows the one with more data after another edit, or one of an entry by hand', () => {
      expect(shown({}, {}, ['title', 'plannedWorkoutId'])).toBe('garmin')
      expect(shown({ source: 'manual' }, {})).toBe('garmin')
      expect(shown({ isDuplicate: true, duplicateOf: 'garmin' }, {})).toBeUndefined()
    })

    it('shows the whole activity instead of one cut short, unless its size was corrected', () => {
      const short = { durationSec: 1800, distanceMeters: 10000 }
      const whole = { durationSec: 3600, distanceMeters: 20000 }
      expect(shown(short, whole)).toBe('garmin')
      expect(shown(short, whole, ['durationSec'])).toBe('strava')
    })

    describe('and it no longer resembles a third copy', () => {
      const data = { averageHr: 100, averageWatts: 200 }
      const corrected = row('strava', { durationSec: 4800, manuallyEditedFields: ['durationSec'] })
      const between = row('intervals', { durationSec: 9000, ...data })
      const longest = row('garmin', { durationSec: 10800, ...data, normalizedPower: 210 })

      it('does not show both of them', () => {
        expect(deduplicationService.areDuplicates(corrected, between)).toBe(true)
        expect(deduplicationService.areDuplicates(corrected, longest)).toBe(false)
        const [group] = deduplicationService.findDuplicateGroups([corrected, between, longest])
        expect(group!.bestWorkoutId).toBe('intervals')
      })

      it('does not take the hidden one from it', () => {
        const hidden = { ...between, isDuplicate: true, duplicateOf: 'garmin' }
        const [group] = deduplicationService.findDuplicateGroups([corrected, hidden, longest])
        expect(group).toMatchObject({ bestWorkoutId: 'intervals', keepWinnerHidden: true })
      })
    })

    it('prefers the one the athlete chose to show', () => {
      expect(shown({}, { manuallyEditedFields: ['chosenCopy'] })).toBe('garmin')
    })
  })

  it('keeps showing the fuller recording that the second comparison chose', () => {
    const size = { time: 1200, track: 0, power: 0 }
    const rows = [
      row('garmin', {
        averageHr: 100,
        recording: { ...size, heartRate: 780 },
        isDuplicate: true,
        duplicateOf: 'strava'
      }),
      row('strava', { averageHr: 100, recording: { ...size, heartRate: 1136 } })
    ]
    expect(deduplicationService.findDuplicateGroups(rows)).toEqual([])
  })

  describe('and two visible workouts that are compared once more', () => {
    const find = (first: object, second: object) =>
      deduplicationService.findDuplicateGroups([row('garmin', first), row('strava', second)], {
        onlyDoubled: true
      })

    it.each([
      ['another sport', {}, { type: 'WeightTraining' }],
      ['another distance', { distanceMeters: 2093 }, { distanceMeters: 1650 }],
      ['another duration and no distance', {}, { durationSec: 2000 }],
      [
        'another duration and a distance logged by hand',
        { distanceMeters: 40000, durationSec: 5400 },
        { source: 'manual', distanceMeters: 5000, durationSec: 3000 }
      ]
    ])('keeps both with %s', (_name, first, second) => {
      expect(find(first, second)).toEqual([])
    })

    it('merges moving and elapsed time of one distance', () => {
      const distance = { distanceMeters: 20000 }
      expect(find(distance, { ...distance, durationSec: 2700 })).toHaveLength(1)
    })

    it.each([
      ['with all of the other one and more', 0, 1136, 'strava'],
      ['unless the other one has power', 700, 1136, 'garmin'],
      ['unless it is about as full', 0, 800, 'garmin']
    ])('shows the recording %s', (_name, power, heartRate, shown) => {
      const size = { time: 1200, track: 0, power: 0 }
      const [group] = find(
        { averageHr: 100, calories: 90, recording: { ...size, heartRate: 780, power } },
        { averageHr: 100, recording: { ...size, heartRate } }
      )
      expect(group!.bestWorkoutId).toBe(shown)
    })
  })

  it('finds two visible workouts that a hidden copy brings into a group of its own', () => {
    // The copy resembles only the ride from Garmin, but it is hidden behind the one from Strava
    const rows = [
      row('fit_file', {
        title: 'garmin',
        type: 'Run',
        durationSec: 3000,
        isDuplicate: true,
        duplicateOf: 'strava'
      }),
      row('garmin'),
      row('strava')
    ]
    const all = deduplicationService.findDuplicateGroups(rows)
    expect(all.filter((group) => group.comparedAgain)).toEqual([])
    const [group] = deduplicationService.findDuplicateGroups(rows, { onlyDoubled: true })
    expect(group!.workouts.map((w) => w.id).sort()).toEqual(['garmin', 'strava'])
  })
})

describe('deduplicationService with entries logged by hand for different plans (CW-1441)', () => {
  const row = (id: string, source: string, extra: object = {}) => ({
    id,
    source,
    externalId: id,
    type: 'Run',
    title: 'Run',
    date: new Date('2026-12-20T12:00:00Z'),
    durationSec: 1800,
    isDuplicate: false,
    duplicateOf: null,
    plannedWorkoutId: null,
    ...extra
  })
  const morning = row('morning', 'manual', { plannedWorkoutId: 'plan-1' })
  const evening = row('evening', 'manual', { plannedWorkoutId: 'plan-2' })
  const garmin = (extra: object = {}) => row('garmin', 'garmin', { averageHr: 140, ...extra })
  const strava = row('strava', 'strava')
  const groupsOf = (rows: any[]) =>
    deduplicationService
      .findDuplicateGroups(rows)
      .map((group) => group.workouts.map((w) => w.id).sort())

  it('keeps both, but still merges two entries for the same plan', () => {
    expect(groupsOf([morning, evening])).toEqual([])
    expect(groupsOf([morning, { ...evening, plannedWorkoutId: 'plan-1' }])).toHaveLength(1)
  })

  it.each([
    ['recordings first', (rows: any[]) => rows],
    ['entries first', (rows: any[]) => [...rows].reverse()]
  ])('joins one of them with the copies from two services, %s', (_name, order) => {
    const [group] = groupsOf(order([garmin(), strava, morning, evening]))
    expect(group).toHaveLength(3)
    expect(group).toEqual(expect.arrayContaining(['garmin', 'strava']))
  })

  it.each([
    ['recordings first', (rows: any[]) => rows],
    ['entries first', (rows: any[]) => [...rows].reverse()]
  ])('keeps the other one after the first was merged, %s', (_name, order) => {
    const merged = [
      garmin({ plannedWorkoutId: 'plan-1' }),
      { ...morning, isDuplicate: true, duplicateOf: 'garmin' },
      evening
    ]
    expect(groupsOf(order(merged))).toEqual([])
    // A copy from another service that arrives later
    expect(groupsOf(order([...merged, strava]))).toEqual([['garmin', 'morning', 'strava']])
  })

  it('joins a recording with the entry for the plan it is linked to', () => {
    expect(groupsOf([garmin({ plannedWorkoutId: 'plan-2' }), morning, evening])).toEqual([
      ['evening', 'garmin']
    ])
  })

  it('keeps two entries without a time apart, also when only one or none has a plan', () => {
    const [walk, other] = [morning, evening].map((w) => ({ ...w, plannedWorkoutId: null }))
    expect(groupsOf([morning, other])).toEqual([])
    expect(groupsOf([walk, other])).toEqual([])
    // A recording joins one of them only
    expect(groupsOf([walk, other, garmin()])[0]).toHaveLength(2)
  })

  it('still merges two entries with nearly the same start', () => {
    const [walk, other] = [morning, evening].map((w) => ({ ...w, plannedWorkoutId: null }))
    const date = new Date('2026-12-20T12:05:00Z')
    expect(groupsOf([walk, { ...other, date }])).toHaveLength(1)
  })

  it('leaves entries alone that the athlete merged', () => {
    const hidden = { ...evening, isDuplicate: true, duplicateOf: 'morning' }
    expect(groupsOf([morning, hidden])).toEqual([])
    expect(groupsOf([garmin(), morning, hidden])).toEqual([['evening', 'garmin', 'morning']])
  })
})

describe('a wheelchair session beside a walk', () => {
  const session = (id: string, type: string, source: string, minute: number) => ({
    id,
    type,
    source,
    externalId: id,
    title: id,
    date: new Date(Date.UTC(2026, 4, 1, 8, minute)),
    durationSec: 20 * 60
  })
  const wheelchair = session('Push', 'Wheelchair', 'garmin', 0)

  it.each(['Walk', 'Run'])('is another activity when the %s starts after it', (type) => {
    const next = session('Later', type, 'manual', 20)
    expect(deduplicationService.areDuplicates(wheelchair, next)).toBe(false)
  })

  it('is the same one when both start together', () => {
    const copy = session('Morning', 'Run', 'strava', 0)
    expect(deduplicationService.areDuplicates(wheelchair, copy)).toBe(true)
  })
})

describe('deduplicationService.areTypesSimilar', () => {
  it('identifies cycling type variations as similar', () => {
    expect(deduplicationService.areTypesSimilar('VirtualRide', 'INDOOR_CYCLING')).toBe(true)
    expect(deduplicationService.areTypesSimilar('Ride', 'Cycling')).toBe(true)
    expect(deduplicationService.areTypesSimilar('EBikeRide', 'Зальный велоспорт')).toBe(true)
  })

  it('identifies a wheelchair session with the run or walk another service calls it', () => {
    expect(deduplicationService.areTypesSimilar('Wheelchair', 'Run')).toBe(true)
    expect(deduplicationService.areTypesSimilar('Walk', 'Wheelchair')).toBe(true)
    expect(deduplicationService.areTypesSimilar('Wheelchair', 'Ride')).toBe(false)
  })

  it('identifies strength and gym variations as similar', () => {
    expect(deduplicationService.areTypesSimilar('Gym', 'WeightTraining')).toBe(true)
    expect(deduplicationService.areTypesSimilar('Strength', 'FITNESS_EQUIPMENT')).toBe(true)
    expect(deduplicationService.areTypesSimilar('Hyrox', 'Gym')).toBe(true)
  })

  it('does not match distinct activity types like Ride and Run', () => {
    expect(deduplicationService.areTypesSimilar('Ride', 'Run')).toBe(false)
  })
})

describe('deduplicationService.calculateCompletenessScore', () => {
  it('correctly scores cycling workouts with power, streams, and distanceMeters', () => {
    const workout = {
      source: 'intervals',
      type: 'Cycling',
      averageWatts: 220,
      normalizedPower: 240,
      tss: 75,
      averageHr: 150,
      distanceMeters: 45000,
      streams: [{ id: 's1' }],
      description: 'Solid workout session'
    }

    const score = deduplicationService.calculateCompletenessScore(workout)
    expect(score).toBeGreaterThan(150)
  })
})

describe('deduplicationService with an estimated training load (CW-1212)', () => {
  const ride = (source: string, extra = {}) => ({
    id: source,
    source,
    externalId: source,
    title: 'Ride',
    type: 'Ride',
    date: new Date('2026-05-03T08:00:00Z'),
    durationSec: 3600,
    plannedWorkoutId: 'planned-existing',
    isDuplicate: false,
    duplicateOf: null,
    ...extra
  })

  it('does not count towards completeness', () => {
    const score = (extra = {}) =>
      deduplicationService.calculateCompletenessScore(ride('garmin', extra))
    expect(score({ tss: 54, tssEstimate: 54 })).toBe(score())
    expect(score({ tss: 90, tssEstimate: 54 })).toBeGreaterThan(score())
  })

  it('follows corrections from the recording that supplied the load until the athlete edits it', async () => {
    const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['strava', 'intervals'] })
    const winner = ride('strava', { tss: 58, tssEstimate: 58, manuallyEditedFields: ['title'] })
    const copy = ride('intervals', { tss: 64, trainingLoad: 64 })
    await deduplicationService.mergeDuplicateGroup({
      workouts: [winner, copy],
      bestWorkoutId: winner.id,
      toDelete: [copy.id]
    })
    const visible = { ...winner, ...workoutUpdate.mock.calls[0]![0].data }
    const correction = {
      ...copy,
      isDuplicate: true,
      duplicateOf: winner.id,
      tss: 72,
      trainingLoad: 72
    }
    expect(visible).toMatchObject({ tss: 64, trainingLoad: 64 })
    const updated = correctCopiedLoad(visible, correction)
    expect(updated).toMatchObject({ tss: 72, trainingLoad: 72 })
    expect(correctCopiedLoad({ ...visible, ...updated }, { ...correction, tss: 73 })).toMatchObject(
      { tss: 73 }
    )
    expect(correctCopiedLoad({ ...visible, manuallyEditedFields: ['tss'] }, correction)).toBeNull()
    expect(correctCopiedLoad({ ...visible, tss: 70 }, correction)).toBeNull()
    expect(correctCopiedLoad({ ...visible, customMetrics: {} }, correction)).toBeNull()
    expect(correctCopiedLoad(visible, { ...correction, id: 'wahoo' })).toBeNull()
  })

  it.each([
    ['an estimate', { tss: 54, tssEstimate: 54 }, { tss: 90 }, 90],
    ['nothing', {}, { tss: 90 }, 90],
    ['nothing, by an estimate,', {}, { tss: 50, tssEstimate: 50 }, 50],
    ['a calculated value', { tss: 60, tssEstimate: 54 }, { tss: 90 }, undefined],
    [
      'an estimate, by another estimate',
      { tss: 54, tssEstimate: 54 },
      { tss: 50, tssEstimate: 50 },
      undefined
    ],
    // An effort score that nobody can reach as a load (CW-1408)
    ['an estimate', { tss: 54, tssEstimate: 54 }, { tss: 200, trimp: 200 }, undefined],
    ['nothing', {}, { tss: 200, trimp: 200 }, undefined],
    ['an effort score', { source: 'strava', tss: 200, trimp: 200 }, { tss: 61 }, 61]
  ])('replaces %s of the visible copy only by a better one', async (_, best, copy, expected) => {
    const { tx } = installTransactionDouble({
      liveWorkoutIds: ['garmin', 'strava'],
      duplicateHasStreams: false
    })
    await deduplicationService.mergeDuplicateGroup({
      workouts: [ride('garmin', best), ride('strava', copy)],
      bestWorkoutId: 'garmin',
      toDelete: ['strava']
    })
    const update = tx.workout.update.mock.calls
      .map(([args]: any) => args)
      .find(({ where }: any) => where.id === 'garmin')
    expect(update.data.tss).toBe(expected)
    expect(update.data.trimp).toBeUndefined()
    // A copied estimate stays recognisable as one.
    expect(update.data.tssEstimate).toBe(expected === 50 ? 50 : undefined)
  })
})

describe('deduplicationService.findProposedLink', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getUserTimezone).mockResolvedValue('America/Chicago')
  })

  it('matches planned workouts using the athlete local day, not the workout timestamp', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'planned-1', title: 'VO2 Max Mixer', type: 'Ride' }
    ] as any)

    const result = await deduplicationService.findProposedLink({
      userId: 'user-1',
      date: new Date('2026-03-29T11:35:10Z'),
      type: 'Ride',
      durationSec: 3600
    })

    expect(getUserTimezone).toHaveBeenCalledWith('user-1')
    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        date: new Date('2026-03-29T00:00:00Z'),
        OR: [
          { completed: false },
          { completed: true, completedWorkouts: { none: { isDuplicate: false } } }
        ],
        completionStatus: { not: 'SKIPPED' }
      },
      select: {
        id: true,
        title: true,
        type: true,
        category: true,
        durationSec: true,
        distanceMeters: true,
        startTime: true,
        date: true,
        completed: true,
        completionStatus: true
      }
    })
    expect(result).toEqual({ id: 'planned-1', title: 'VO2 Max Mixer', type: 'Ride' })
  })
})

/**
 * CW-262 — duplicate groups are computed once per run, before any merge
 * transaction opens (`findDuplicateGroups` in `trigger/deduplicate-workouts.ts`).
 * A workout named by a group can therefore be deleted before its merge runs —
 * by the user, or by a concurrent dedup/ingest path — and Prisma answers the
 * `where`-targeted update with `P2025`, rolling the whole merge back
 * (Sentry `COACH-WATTS-WEB-H`).
 */
class PrismaRecordNotFoundError extends Error {
  code = 'P2025'

  constructor(subject: string) {
    super(
      'An operation failed because it depends on one or more records that were required but ' +
        `not found. No record was found for an update. (${subject})`
    )
    this.name = 'PrismaClientKnownRequestError'
  }
}

/**
 * `WorkoutStream.workoutId` and `WorkoutExercise.workoutId` are foreign keys to
 * `Workout.id`, so a transfer that points them at a deleted primary is rejected
 * by the constraint rather than by a missing target row — a different code, and
 * one the service must keep surfacing.
 */
class PrismaForeignKeyError extends Error {
  code = 'P2003'

  constructor(subject: string) {
    super(`Foreign key constraint violated on the constraint: \`${subject}\``)
    this.name = 'PrismaClientKnownRequestError'
  }
}

/**
 * Minimal stand-in for the interactive transaction client, backed by a set of
 * workout ids that still exist. Writes aimed at an id outside that set fail the
 * way Prisma does: `P2025` when the row being *updated* is gone, `P2003` when
 * the row being *referenced* is gone. Rollback is not modelled: the assertions
 * are about what the service does with the error, and the real transaction
 * discards every write in the block regardless.
 */
function createTransactionDouble(liveWorkoutIds: string[]) {
  const live = new Set(liveWorkoutIds)

  const workoutUpdate = vi.fn(async ({ where }: any) => {
    if (!live.has(where.id)) throw new PrismaRecordNotFoundError(`workout ${where.id}`)
    return { id: where.id }
  })

  const tx = {
    $queryRaw: vi.fn(async () => []),
    planAdherence: prisma.planAdherence,
    plannedWorkout: {
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 1 }))
    },
    workoutStream: {
      // Null either way in these fixtures: the primary has no stream of its own,
      // and when the primary is deleted its stream row cascades away with it
      // (`onDelete: Cascade`). Both answers open the transfer path below.
      findUnique: vi.fn(async () => null),
      update: vi.fn(async ({ where, data }: any) => {
        if (!live.has(where.workoutId)) {
          throw new PrismaRecordNotFoundError(`stream of workout ${where.workoutId}`)
        }
        if (!live.has(data.workoutId)) {
          throw new PrismaForeignKeyError('WorkoutStream_workoutId_fkey')
        }
        return { workoutId: data.workoutId }
      })
    },
    workoutStreamV2: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async () => ({}))
    },
    personalBest: {
      updateMany: vi.fn(async () => ({ count: 0 })),
      findMany: vi.fn(async () => [] as any[]),
      deleteMany: vi.fn(async () => ({ count: 0 }))
    },
    user: {
      findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: null })),
      update: vi.fn(async () => ({ updatedAt: new Date() }))
    },
    workoutExercise: {
      // Zero either way, for the same cascade reason as the stream lookup.
      count: vi.fn(async () => 0),
      updateMany: vi.fn(async ({ data }: any) => {
        if (!live.has(data.workoutId)) {
          throw new PrismaForeignKeyError('WorkoutExercise_workoutId_fkey')
        }
        return { count: 1 }
      })
    },
    workout: {
      findMany: vi.fn(async () => [] as any[]),
      update: workoutUpdate,
      // Another visible workout still completes the plan.
      count: vi.fn(async () => 1),
      findUnique: vi.fn(async (_args: any) => null as any),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => ({ id: where.id }))
    }
  }

  return { live, tx, workoutUpdate }
}

function installTransactionDouble(options: {
  liveWorkoutIds: string[]
  duplicateHasStreams?: boolean
}) {
  const double = createTransactionDouble(options.liveWorkoutIds)

  // `mergeDuplicateGroup` re-reads the duplicates just before the transaction;
  // rows deleted in the meantime are simply absent from the result.
  // The links and manual edits are those of the group, so that read finds nothing newer.
  vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where, select }: any) =>
    (where.id.in as string[])
      .filter((id) => double.live.has(id) && !select.autoLinkDisabledAt)
      .map((id) => ({
        id,
        plannedWorkoutId: null,
        streams: options.duplicateHasStreams ? { id: `stream-of-${id}` } : null
      }))) as any)

  vi.mocked(prisma.$transaction as any).mockImplementation(async (callback: any) =>
    callback(double.tx)
  )

  return double
}

function buildGroup(
  primaryId: string,
  duplicateId: string,
  duplicateOverrides: Record<string, unknown> = {}
) {
  return {
    workouts: [
      {
        id: primaryId,
        source: 'garmin',
        type: 'Ride',
        date: new Date('2026-03-09T10:00:00Z'),
        durationSec: 3600,
        // Pre-linked so the merge does not go looking for a planned workout.
        plannedWorkoutId: 'planned-existing'
      },
      {
        id: duplicateId,
        source: 'strava',
        type: 'Ride',
        date: new Date('2026-03-09T10:01:00Z'),
        durationSec: 3610,
        plannedWorkoutId: null,
        averageHr: 150,
        ...duplicateOverrides
      }
    ],
    bestWorkoutId: primaryId,
    toDelete: [duplicateId]
  }
}

describe('deduplicationService.mergeDuplicateGroup with two planned workouts', () => {
  it.each([
    [false, ['planned-other']],
    [true, []]
  ])('plans the one of a copy again (hidden before: %s)', async (isDuplicate, expected) => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['garmin', 'strava'] })
    const update = vi.fn()
    Object.assign(tx, {
      $queryRaw: vi.fn(async () => []),
      plannedWorkout: { update },
      workout: { ...tx.workout, count: vi.fn(async () => 0) }
    })

    await deduplicationService.mergeDuplicateGroup(
      buildGroup('garmin', 'strava', { plannedWorkoutId: 'planned-other', isDuplicate })
    )

    expect(update.mock.calls.map(([args]) => args.where.id)).toEqual(expected)
  })
})

describe('deduplicationService.mergeDuplicateGroup energy', () => {
  async function merge(winner: object, copy: Record<string, unknown>) {
    const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['best', 'copy'] })
    const group = buildGroup('best', 'copy', copy)
    Object.assign(group.workouts[0]!, winner)
    await deduplicationService.mergeDuplicateGroup(group)
    return (workoutUpdate.mock.calls[0]![0] as any).data
  }
  it('stores a Strava run cadence in steps when Garmin wins the merge', async () => {
    const data = await merge(
      { type: 'Run', source: 'garmin' },
      { type: 'TrailRun', source: 'strava', averageCadence: 84, maxCadence: 97 }
    )
    expect(data).toMatchObject({ averageCadence: 168, maxCadence: 194 })
  })

  it('preserves cycling rpm and an existing Garmin reading', async () => {
    const copy = { averageCadence: 84, maxCadence: 97 }
    expect(await merge({}, copy)).toMatchObject(copy)
    const data = await merge({ type: 'Run', averageCadence: 166 }, { type: 'Run', ...copy })
    expect(data).not.toHaveProperty('averageCadence')
    expect(data.maxCadence).toBe(194)
  })

  const oldWhoop = { source: 'whoop', kilojoules: 2092, calories: null }

  it.each([0, 45])('keeps a load of %i that the athlete entered on a copy', async (tss) => {
    const copy = { tss, trainingLoad: tss, manuallyEditedFields: ['tss', 'trainingLoad'] }
    expect(await merge({ tss: 80, trainingLoad: 80 }, copy)).toMatchObject(copy)
  })

  it('keeps a load of 0 that the athlete entered on a workout they created', async () => {
    const winner = { source: 'manual', tss: 0, trainingLoad: null }
    const data = await merge(winner, { tss: 80, trainingLoad: 80 })
    expect(data).not.toHaveProperty('tss')
    expect(data).not.toHaveProperty('trainingLoad')
  })

  it('copies the calories of an old WHOOP workout, not its energy as mechanical work', async () => {
    const data = await merge({ source: 'intervals' }, oldWhoop)
    expect(data.calories).toBe(500)
    expect(data).not.toHaveProperty('kilojoules')
  })

  it('copies the mechanical work of another source as it is', async () => {
    const data = await merge({ source: 'intervals' }, { kilojoules: 480 })
    expect(data.kilojoules).toBe(480)
    expect(data).not.toHaveProperty('calories')
  })

  it.each([
    ['without energy', {}, { calories: 500, kilojoules: null }],
    ['with energy', { kilojoules: 480, calories: 510 }, { calories: 500, kilojoules: 480 }]
  ])('converts an old WHOOP winner before a copy %s fills it', async (_name, copy, expected) => {
    expect(await merge(oldWhoop, copy)).toMatchObject(expected)
  })

  it.each([
    ['cleared by the athlete', { calories: 0, manuallyEditedFields: ['calories'] }],
    ['missing', { calories: null }]
  ])('gives a WHOOP winner no mechanical work beside calories %s', async (_name, winner) => {
    const data = await merge({ source: 'whoop', kilojoules: null, ...winner }, { kilojoules: 720 })
    expect(data).not.toHaveProperty('kilojoules')
  })

  it('gives a WHOOP winner the mechanical work beside its calories', async () => {
    const data = await merge(
      { source: 'whoop', kilojoules: null, calories: 650 },
      { kilojoules: 720 }
    )
    expect(data.kilojoules).toBe(720)
  })
})

describe('deduplicationService.mergeDuplicateGroup and the comparison with the plan', () => {
  const discarded = () => vi.mocked(prisma.planAdherence.deleteMany).mock.calls
  const merge = async (
    winner: object,
    copy: Record<string, unknown>,
    duplicateHasStreams = false
  ) => {
    vi.mocked(prisma.planAdherence.deleteMany).mockClear()
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['a', 'b'], duplicateHasStreams })
    const group = buildGroup('a', 'b', copy)
    Object.assign(group.workouts[0]!, { averageWatts: null, distanceMeters: 30000 }, winner)
    return { tx, run: () => deduplicationService.mergeDuplicateGroup(group) }
  }

  it.each([
    ['power', {}, { averageWatts: 200 }, 1],
    ['a load', {}, { tss: 80 }, 1],
    ['a value that a sync emptied', {}, { averageHr: 150, isDuplicate: true, duplicateOf: 'a' }, 0],
    ['a device name', { averageHr: 150 }, { deviceName: 'Edge' }, 0]
  ])('the analysis is outdated when a copy brings %s', async (_name, winner, copy, count) => {
    vi.mocked(workoutRepository.markAnalysisOutdated).mockClear()
    const { run } = await merge(winner, { averageHr: null, ...copy })
    await run()
    expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledTimes(count)
  })

  it('the analysis is outdated when a copy brings the recording', async () => {
    vi.mocked(workoutRepository.markAnalysisOutdated).mockClear()
    const { run } = await merge({ averageHr: 150 }, {}, true)
    await run()
    expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledExactlyOnceWith(
      'a',
      undefined,
      expect.anything()
    )
  })

  it.each([
    ['a new copy', {}, 1],
    ['a copy that was merged before', { isDuplicate: true, duplicateOf: 'a' }, 0]
  ])('goes when an estimate gives way to the load of %s: %#', async (_name, copy, count) => {
    vi.mocked(workoutRepository.markAnalysisOutdated).mockClear()
    const { run } = await merge(
      { averageHr: 150, tss: 36, tssEstimate: 36 },
      { tss: 70, trainingLoad: null, ...copy }
    )
    await run()
    expect(discarded()).toHaveLength(count)
    expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledTimes(count)
  })

  it('goes when a copy brings power, but not again for the same data', async () => {
    const { run } = await merge({}, { averageWatts: 200 })
    await run()
    expect(discarded()).toEqual([[{ where: { workoutId: 'a' } }]])
    await run()
    expect(discarded()).toHaveLength(1)
  })

  it('stays when a sync emptied a value that a merged copy fills again', async () => {
    const { run } = await merge({}, { averageWatts: 200, isDuplicate: true, duplicateOf: 'a' })
    await run()
    expect(discarded()).toEqual([])
  })

  it('stays when a copy only fills other values', async () => {
    const { run } = await merge({}, { averageHr: 150 })
    await run()
    expect(discarded()).toEqual([])
  })

  it('goes when a copy brings the exercises', async () => {
    const { run } = await merge({ averageHr: 150 }, { exercises: [{ id: 'squat' }] })
    await run()
    expect(discarded()).toEqual([[{ where: { workoutId: 'a' } }]])
  })

  it.each([
    ['goes when the workout gets its first streams', null, 1],
    ['stays when it had streams', { id: 'own' }, 0]
  ])('%s', async (_name, own, count) => {
    const { tx, run } = await merge({}, {}, true)
    tx.workoutStreamV2.findUnique.mockResolvedValue(own as any)
    await run()
    expect(discarded()).toHaveLength(count)
  })
})

describe('deduplicationService.mergeDuplicateGroup with a winner that stays hidden', () => {
  const run = async (planOfCopy: string | null, linkedVisible: number, manual = false) => {
    const { tx, workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['best', 'copy'] })
    const updateMany = vi.fn(async (_args: any) => ({ count: linkedVisible }))
    Object.assign(tx.workout, { updateMany, count: vi.fn(async () => linkedVisible) })
    Object.assign(tx, { $queryRaw: vi.fn(async () => []) })
    tx.workout.findUnique.mockImplementation(async ({ where }) =>
      where.id === 'visible'
        ? { isDuplicate: false, duplicateOf: null, manuallyEditedFields: ['title'] }
        : { isDuplicate: true, duplicateOf: 'visible' }
    )
    vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
      where.autoLinkDisabledAt
        ? []
        : [
            {
              id: 'copy',
              plannedWorkoutId: planOfCopy,
              manuallyEditedFields: manual ? ['plannedWorkoutId'] : [],
              streams: null
            }
          ]) as any)
    const match = vi
      .spyOn(deduplicationService, 'findProposedLink')
      .mockResolvedValue({ id: 'matching' })
    const group = buildGroup('best', 'copy', { plannedWorkoutId: planOfCopy })
    group.workouts[0]!.plannedWorkoutId = null as any

    await deduplicationService.mergeDuplicateGroup({ ...group, keepWinnerHidden: true })

    match.mockRestore()
    expect((workoutUpdate.mock.calls[0]![0] as any).data).not.toHaveProperty('plannedWorkoutId')
    return { tx, updateMany }
  }

  it('completes no matching plan', async () => {
    const { tx } = await run(null, 0)
    expect(tx.plannedWorkout.updateMany).not.toHaveBeenCalled()
  })

  it('moves a manual plan choice through a hidden winner to the visible workout', async () => {
    const { updateMany } = await run('plan', 1, true)
    expect(updateMany.mock.calls[0]![0].data).toEqual({
      plannedWorkoutId: 'plan',
      manuallyEditedFields: ['title', 'plannedWorkoutId'],
      customMetrics: {
        movedByMerge: {
          plan: {
            from: 'copy',
            planId: 'plan',
            manual: true,
            wasManual: false,
            autoLinkDisabledAt: null
          }
        }
      }
    })
  })

  it('leaves the plan of a copy to the visible workout', async () => {
    const { tx, updateMany } = await run('plan', 1)
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: expect.objectContaining({ id: 'visible', plannedWorkoutId: null }),
      data: {
        plannedWorkoutId: 'plan',
        customMetrics: {
          movedByMerge: {
            plan: {
              from: 'copy',
              planId: 'plan',
              manual: false,
              wasManual: false,
              autoLinkDisabledAt: null
            }
          }
        }
      }
    })
    expect(tx.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('plans the session of a copy again when the visible workout has another plan', async () => {
    const { tx } = await run('plan', 0)
    expect(tx.plannedWorkout.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'plan' },
      data: { completed: false, completionStatus: 'PENDING' }
    })
  })
})

describe('deduplicationService.mergeDuplicateGroup with a skipped plan', () => {
  it('detaches a skipped plan when a repair treats the hidden winner as visible', async () => {
    const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['best', 'copy'] })
    const group = buildGroup('best', 'copy')
    Object.assign(group.workouts[0]!, {
      isDuplicate: false,
      storedDuplicateOf: 'old',
      plannedWorkoutId: 'skipped',
      manuallyEditedFields: ['plannedWorkoutId']
    })
    vi.mocked(prisma.workout.findFirst).mockResolvedValueOnce({ id: 'best' } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([{ id: 'skipped' }] as any)

    await deduplicationService.mergeDuplicateGroup(group)

    expect(workoutUpdate.mock.calls[0]![0].data).toMatchObject({
      plannedWorkoutId: null,
      manuallyEditedFields: []
    })
  })

  it.each(['best', 'copy'])(
    'leaves a skipped plan on the hidden %s out of the visible activity',
    async (hidden) => {
      const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['best', 'copy'] })
      const group = buildGroup('best', 'copy')
      for (const workout of group.workouts) {
        const isDuplicate = workout.id === hidden
        Object.assign(workout, { isDuplicate, plannedWorkoutId: isDuplicate ? 'skipped' : null })
      }
      vi.mocked(prisma.workout.findMany).mockImplementation((async ({ select }: any) =>
        select.streams ? [group.workouts[1]] : []) as any)
      if (hidden === 'best')
        vi.mocked(prisma.workout.findFirst).mockResolvedValueOnce({ id: 'best' } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([{ id: 'skipped' }] as any)
      const match = vi.spyOn(deduplicationService, 'findProposedLink').mockResolvedValue(null)
      try {
        await deduplicationService.mergeDuplicateGroup(group)
        const visible = { ...group.workouts[0], ...workoutUpdate.mock.calls[0]![0].data }
        expect(visible.plannedWorkoutId).toBeNull()
      } finally {
        match.mockRestore()
      }
    }
  )

  it('does not complete the plan of a copy', async () => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best', 'copy'] })
    vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
      where.autoLinkDisabledAt
        ? []
        : [{ id: 'copy', plannedWorkoutId: 'plan', streams: null }]) as any)
    const group = buildGroup('best', 'copy', { plannedWorkoutId: 'plan' })
    group.workouts[0]!.plannedWorkoutId = null as any

    await deduplicationService.mergeDuplicateGroup(group)

    expect(tx.plannedWorkout.update).not.toHaveBeenCalled()
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'plan', completionStatus: { not: 'SKIPPED' } } })
    )
  })
})

describe('deduplicationService.mergeDuplicateGroup concurrent deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('skips the group when the primary workout is deleted before the merge transaction', async () => {
    const group = buildGroup('best-gone', 'duplicate-1')
    // Primary already deleted; the duplicate is still there.
    const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['duplicate-1'] })

    const result = await deduplicationService.mergeDuplicateGroup(group)

    expect(result).toEqual({ deletedCount: 0, keptCount: 0, skipped: true })
    expect(workoutUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'best-gone' } })
    )
    // Step 6 never runs, so the surviving duplicate is not flagged against a
    // primary that no longer exists.
    expect(workoutUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'duplicate-1' } })
    )
  })

  it('skips the group when a non-primary member is deleted before the merge transaction', async () => {
    const group = buildGroup('best-1', 'duplicate-gone')
    // Primary survives; the duplicate is gone, so it only fails at step 6.
    const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['best-1'] })

    const result = await deduplicationService.mergeDuplicateGroup(group)

    expect(result).toEqual({ deletedCount: 0, keptCount: 0, skipped: true })
    expect(workoutUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'duplicate-gone' } })
    )
  })

  it('keeps merging the remaining groups of the run after a stale group is skipped', async () => {
    const staleGroup = buildGroup('stale-best', 'stale-duplicate')
    const healthyGroup = buildGroup('healthy-best', 'healthy-duplicate')

    const { workoutUpdate } = installTransactionDouble({
      liveWorkoutIds: ['stale-duplicate', 'healthy-best', 'healthy-duplicate']
    })

    // Mirrors the per-group loop in `trigger/deduplicate-workouts.ts`: it has no
    // error handling of its own, so a throw from any group aborts the batch.
    const results = []
    for (const group of [staleGroup, healthyGroup]) {
      results.push(await deduplicationService.mergeDuplicateGroup(group))
    }

    expect(results[0]).toEqual({ deletedCount: 0, keptCount: 0, skipped: true })
    expect(results[1]).toEqual({ deletedCount: 1, keptCount: 1 })

    expect(workoutUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'healthy-best' },
        data: expect.objectContaining({ averageHr: 150 })
      })
    )
    expect(workoutUpdate).toHaveBeenCalledWith({
      where: { id: 'healthy-duplicate' },
      data: { isDuplicate: true, duplicateOf: 'healthy-best', autoLinkDisabledAt: null }
    })
  })

  it('skips the group when the primary is deleted and a surviving duplicate has streams', async () => {
    const group = buildGroup('best-gone', 'duplicate-1')
    // The primary is gone, so its own stream row has cascaded away and the
    // "does the primary already have streams?" guard opens the transfer path.
    // Transferring the duplicate's stream would point an FK at a deleted
    // workout, which is a P2003 — not the P2025 that identifies a stale group.
    const { tx } = installTransactionDouble({
      liveWorkoutIds: ['duplicate-1'],
      duplicateHasStreams: true
    })

    const result = await deduplicationService.mergeDuplicateGroup(group)

    expect(result).toEqual({ deletedCount: 0, keptCount: 0, skipped: true })
    // The group is abandoned before the transfer is ever attempted.
    expect(tx.workoutStream.update).not.toHaveBeenCalled()
  })

  it('skips the group when the primary is deleted and a surviving duplicate has exercises', async () => {
    const group = buildGroup('best-gone', 'duplicate-1', {
      exercises: [{ id: 'exercise-1' }]
    })
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['duplicate-1'] })

    const result = await deduplicationService.mergeDuplicateGroup(group)

    expect(result).toEqual({ deletedCount: 0, keptCount: 0, skipped: true })
    expect(tx.workoutExercise.updateMany).not.toHaveBeenCalled()
  })

  it('moves the records of the copies to the visible workout', async () => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'dup-1'] })

    await deduplicationService.mergeDuplicateGroup(buildGroup('best-1', 'dup-1'))

    expect(tx.personalBest.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { workoutId: { in: ['dup-1'] } },
      data: { workoutId: 'best-1' }
    })
    expect(tx.personalBest.deleteMany).not.toHaveBeenCalled()
  })

  it.each([
    ['the end of the links', { 'best-1': 'middle', middle: 'visible' }, 'visible'],
    ['itself when copies point at each other', { 'best-1': 'middle', middle: 'best-1' }, 'best-1']
  ])('moves the records of a hidden winner to %s', async (_case, links, expected) => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'dup-1'] })
    tx.workout.findUnique.mockImplementation(async ({ where }) => {
      const duplicateOf = (links as Record<string, string>)[where.id] ?? null
      return { isDuplicate: duplicateOf !== null, duplicateOf }
    })

    await deduplicationService.mergeDuplicateGroup({
      ...buildGroup('best-1', 'dup-1'),
      keepWinnerHidden: true
    })

    expect(tx.personalBest.updateMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ data: { workoutId: expected } })
    )
  })

  it('works the records of a hidden whole copy out again', async () => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'whole-1'] })
    tx.personalBest.findMany.mockResolvedValue([{ type: 'POWER_20M', category: 'CYCLE' }])
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(true)

    const check = vi.spyOn(pbDetectionService, 'rebuildUnsupported').mockResolvedValue()

    await deduplicationService.mergeDuplicateGroup({
      ...buildGroup('best-1', 'whole-1'),
      wholeCopyIds: ['whole-1']
    })

    expect(tx.personalBest.updateMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ where: { workoutId: { in: [] } } })
    )
    expect(tx.personalBest.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: expect.objectContaining({ workoutId: 'whole-1' })
    })
    expect(rebuild.mock.calls[0]![1]).toEqual(['POWER_20M'])
    // Due in the same transaction, in case the process stops before the rebuild
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { personalBestsBackfilledAt: null } })
    )
    expect(check.mock.calls[0]![1]).toBe('best-1')
    check.mockRestore()
    rebuild.mockRestore()
  })

  it('moves a V1-only donor independently of V2', async () => {
    const { tx } = installTransactionDouble({
      liveWorkoutIds: ['best-1', 'duplicate-1'],
      duplicateHasStreams: true
    })
    await deduplicationService.mergeDuplicateGroup(buildGroup('best-1', 'duplicate-1'))
    expect(tx.workoutStream.update).toHaveBeenCalledWith({
      where: { workoutId: 'duplicate-1' },
      data: { workoutId: 'best-1' },
      select: { id: true }
    })
    expect(tx.workoutStreamV2.update).not.toHaveBeenCalled()
  })

  it('preserves an existing V1 destination even when a donor exists', async () => {
    const { tx } = installTransactionDouble({
      liveWorkoutIds: ['best-1', 'duplicate-1'],
      duplicateHasStreams: true
    })
    tx.workoutStream.findUnique.mockResolvedValueOnce({ id: 'existing' } as never)
    await deduplicationService.mergeDuplicateGroup(buildGroup('best-1', 'duplicate-1'))
    expect(tx.workoutStream.update).not.toHaveBeenCalled()
  })

  it('moves a V2-only donor through the transaction', async () => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    tx.workoutStreamV2.findFirst.mockResolvedValueOnce({ id: 'v2' } as never)
    await deduplicationService.mergeDuplicateGroup(buildGroup('best-1', 'duplicate-1'))
    expect(tx.workoutStreamV2.findFirst).toHaveBeenCalledWith({
      where: { workoutId: { in: ['duplicate-1'] } },
      select: { id: true }
    })
    expect(tx.workoutStreamV2.update).toHaveBeenCalledWith({
      where: { id: 'v2' },
      data: { workoutId: 'best-1' },
      select: { id: true }
    })
    expect(tx.workoutStream.update).not.toHaveBeenCalled()
  })

  it('preserves an existing V2 destination', async () => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    tx.workoutStreamV2.findUnique.mockResolvedValueOnce({ id: 'existing' } as never)
    await deduplicationService.mergeDuplicateGroup(buildGroup('best-1', 'duplicate-1'))
    expect(tx.workoutStreamV2.findFirst).not.toHaveBeenCalled()
    expect(tx.workoutStreamV2.update).not.toHaveBeenCalled()
  })

  it('propagates a failure after the V2 transfer', async () => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    tx.workoutStreamV2.findFirst.mockResolvedValueOnce({ id: 'v2' } as never)
    tx.workoutExercise.count.mockRejectedValueOnce(new Error('later failure') as never)
    await expect(
      deduplicationService.mergeDuplicateGroup(buildGroup('best-1', 'duplicate-1'))
    ).rejects.toThrow('later failure')
    expect(tx.workoutStreamV2.update).toHaveBeenCalledOnce()
  })

  it('still surfaces database failures that are not a missing target row', async () => {
    const group = buildGroup('best-1', 'duplicate-1')
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })

    const constraintViolation = Object.assign(new Error('Unique constraint failed'), {
      code: 'P2002'
    })
    tx.workout.update.mockRejectedValueOnce(constraintViolation as never)

    await expect(deduplicationService.mergeDuplicateGroup(group)).rejects.toThrow(
      'Unique constraint failed'
    )
  })
})

describe('deduplicationService with a changed winner (CW-798)', () => {
  it.each([false, true])('leaves exactly one visible copy (winner hidden: %s)', async (hidden) => {
    const base = {
      type: 'Ride',
      date: new Date('2026-03-09T10:00:00Z'),
      durationSec: 3600,
      plannedWorkoutId: 'planned-existing',
      isDuplicate: false,
      duplicateOf: null
    }
    const rows: Record<string, any>[] = [
      { ...base, id: 'a', source: 'garmin', averageHr: 150 },
      { ...base, id: 'b', source: 'strava' }
    ]
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['a', 'b'] })
    tx.workout.update = vi.fn(async ({ where, data }: any) =>
      Object.assign(
        rows.find((row) => row.id === where.id)!,
        data
      )
    ) as any
    const run = async () => {
      const groups = deduplicationService.findDuplicateGroups(structuredClone(rows))
      for (const group of groups) await deduplicationService.mergeDuplicateGroup(group)
      return groups.length
    }

    if (hidden) {
      expect(await run()).toBe(1)
      expect(rows[1]).toMatchObject({ isDuplicate: true, duplicateOf: 'a' })
    }
    Object.assign(rows[1]!, { averageHr: 150, averageWatts: 200, normalizedPower: 220 })

    expect(await run()).toBe(1)
    const resolved = [
      expect.objectContaining({ id: 'a', isDuplicate: true, duplicateOf: 'b' }),
      expect.objectContaining({ id: 'b', isDuplicate: false, duplicateOf: null })
    ]
    expect(rows).toEqual(resolved)
    expect(await run()).toBe(0)
    expect(rows).toEqual(resolved)
  })

  describe('when a copy stops clearly before the other one (CW-1180)', () => {
    const base = {
      userId: 'user-1',
      type: 'Ride',
      date: new Date('2026-03-09T10:00:00Z'),
      plannedWorkoutId: 'planned-existing',
      isDuplicate: false,
      duplicateOf: null
    }
    const short = (extra = {}): Record<string, any> => ({
      ...base,
      id: 'short',
      source: 'garmin',
      durationSec: 1800,
      distanceMeters: 10_200,
      averageWatts: 200,
      averageHr: 150,
      tss: 40,
      calories: 300,
      ...extra
    })
    const long = (extra = {}): Record<string, any> => ({
      ...base,
      id: 'long',
      source: 'strava',
      durationSec: 3500,
      distanceMeters: 19_900,
      ...extra
    })
    const run = async (rows: Record<string, any>[]) => {
      const { tx } = installTransactionDouble({ liveWorkoutIds: ['short', 'long'] })
      tx.workout.update = vi.fn(async ({ where, data }: any) =>
        Object.assign(
          rows.find((row) => row.id === where.id)!,
          data
        )
      ) as any
      const groups = deduplicationService.findDuplicateGroups(structuredClone(rows))
      for (const group of groups) await deduplicationService.mergeDuplicateGroup(group)
      return groups.length
    }

    it('shows the longer one, without the totals of the shorter one', async () => {
      const rows = [short(), long()]
      expect(await run(rows)).toBe(1)
      expect(rows[0]).toMatchObject({ isDuplicate: true, duplicateOf: 'long' })
      expect(rows[1]).toMatchObject({ isDuplicate: false, averageWatts: 200, averageHr: 150 })
      expect(rows[1]).not.toHaveProperty('tss')
      expect(rows[1]).not.toHaveProperty('calories')
      expect(normalizeTSS).toHaveBeenCalledWith('long', 'user-1')
      expect(await run(rows)).toBe(0)
    })

    it.each([
      ['only the elapsed time is longer', short(), long({ distanceMeters: 10_300 })],
      ['the rest was driven', short(), long({ distanceMeters: 45_000 })],
      ['it was entered by hand', short(), long({ source: 'manual' })]
    ])('keeps the one with more data when %s', async (_, first, second) => {
      const rows = [first, second]
      expect(await run(rows)).toBe(1)
      expect(rows[1]).toMatchObject({ isDuplicate: true, duplicateOf: 'short' })
    })

    it('shows the longest of three', async () => {
      const middle = long({
        id: 'middle',
        distanceMeters: 12_300,
        durationSec: 2200,
        averageHr: 140
      })
      for (const rows of [
        [short(), middle, long()],
        [long(), middle, short()]
      ]) {
        const [group] = deduplicationService.findDuplicateGroups(rows)
        expect(group).toMatchObject({ bestWorkoutId: 'long' })
      }
      expect(deduplicationService.rankCopies([middle, short(), long()])[0]!.id).toBe('long')
    })

    it('leaves chains and merges made by hand alone', () => {
      const chain = [
        short(),
        long({ id: 'middle', distanceMeters: 10_300, isDuplicate: true, duplicateOf: 'short' }),
        long({ isDuplicate: true, duplicateOf: 'middle' })
      ]
      expect(deduplicationService.findDuplicateGroups(chain)[0]!.bestWorkoutId).toBe('short')

      const byHand = [
        long({ id: 'other', date: new Date('2026-03-09T16:20:00Z') }),
        short({ isDuplicate: true, duplicateOf: 'other' }),
        long()
      ]
      expect(deduplicationService.findDuplicateGroups(byHand)).toMatchObject([
        { bestWorkoutId: 'short', toDelete: ['long'], keepWinnerHidden: true }
      ])
    })

    it('leaves copies alone that were merged before', async () => {
      expect(await run([short(), long({ isDuplicate: true, duplicateOf: 'short' })])).toBe(0)
    })
  })

  it('merges a group again when its winner is still hidden', () => {
    const [winner, loser] = buildGroup('b', 'a').workouts
    const groups = deduplicationService.findDuplicateGroups([
      { ...winner, averageWatts: 200, isDuplicate: true, duplicateOf: 'a' },
      { ...loser, isDuplicate: true, duplicateOf: 'b' }
    ])
    expect(groups).toMatchObject([{ bestWorkoutId: 'b', toDelete: ['a'] }])
  })

  it.each(['new copy visible', 'copy already linked to the winner'])(
    'keeps a winner hidden that the user merged into another workout (%s)',
    async (state) => {
      const linked = state !== 'new copy visible'
      const base = { type: 'Ride', durationSec: 3600, plannedWorkoutId: 'planned-existing' }
      const date = new Date('2026-03-09T10:00:00Z')
      const rows: Record<string, any>[] = [
        // Too far away in time to be grouped with the other two.
        { ...base, id: 'x', source: 'fit_file', date: new Date('2026-03-09T16:20:00Z') },
        { ...base, id: 'w', source: 'garmin', date, averageHr: 150 },
        { ...base, id: 'l', source: 'strava', date }
      ]
      Object.assign(rows[0]!, { isDuplicate: false, duplicateOf: null })
      Object.assign(rows[1]!, { isDuplicate: true, duplicateOf: 'x' })
      Object.assign(rows[2]!, { isDuplicate: linked, duplicateOf: linked ? 'w' : null })
      const { tx } = installTransactionDouble({ liveWorkoutIds: ['x', 'w', 'l'] })
      tx.workout.update = vi.fn(async ({ where, data }: any) =>
        Object.assign(
          rows.find((row) => row.id === where.id)!,
          data
        )
      ) as any
      const run = async () => {
        const groups = deduplicationService.findDuplicateGroups(structuredClone(rows))
        for (const group of groups) await deduplicationService.mergeDuplicateGroup(group)
        return groups.length
      }

      expect(await run()).toBe(linked ? 0 : 1)
      expect(rows).toMatchObject([
        { id: 'x', isDuplicate: false, duplicateOf: null },
        { id: 'w', isDuplicate: true, duplicateOf: 'x' },
        { id: 'l', isDuplicate: true, duplicateOf: 'w' }
      ])
      expect(await run()).toBe(0)
    }
  )
})

describe('deduplicationService.planDuplicateRepair (CW-1180)', () => {
  const row = (
    id: string,
    source: string,
    time: string,
    duplicateOf?: string | null,
    extra = {}
  ) => ({
    id,
    source,
    externalId: `${source}-${id}`,
    title: 'Rowing',
    type: 'Rowing',
    date: new Date(`2026-12-20T${time}:00Z`),
    durationSec: 570,
    // Pre-linked so the merge does not go looking for a planned workout.
    plannedWorkoutId: 'planned-existing',
    isDuplicate: duplicateOf !== undefined,
    duplicateOf: duplicateOf ?? null,
    ...extra
  })

  /** Applies the plan the way the repair command does, and returns the link of each workout. */
  const repair = async (rows: any[]) => {
    const plan = deduplicationService.planDuplicateRepair(structuredClone(rows))
    const find = (id: string) => rows.find((w) => w.id === id)!
    const { tx } = installTransactionDouble({ liveWorkoutIds: rows.map((w) => w.id) })
    tx.workout.update = vi.fn(async ({ where, data }: any) =>
      Object.assign(find(where.id), data)
    ) as any
    ;(tx.workout as any).updateMany = vi.fn(async ({ where, data }: any) => {
      for (const id of where.id.in) {
        if (where.duplicateOf.in.includes(find(id).duplicateOf)) Object.assign(find(id), data)
      }
    })
    for (const group of plan.merges) await deduplicationService.mergeDuplicateGroup(group)
    for (const id of plan.toShow) Object.assign(find(id), { isDuplicate: false, duplicateOf: null })

    expect(deduplicationService.planDuplicateRepair(structuredClone(rows))).toMatchObject({
      merges: [],
      toShow: []
    })
    for (const w of rows) expect(w.isDuplicate).toBe(w.duplicateOf !== null)
    return {
      issues: plan.issues.map(({ issue }) => issue),
      links: Object.fromEntries(rows.map((w) => [w.id, w.duplicateOf]))
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the best copy of a cycle of two or three', async () => {
    expect(
      await repair([row('a', 'strava', '10:00', 'b'), row('b', 'garmin', '10:00', 'a')])
    ).toEqual({ issues: ['cycle', 'cycle'], links: { a: 'b', b: null } })
    expect(
      await repair([
        row('a', 'strava', '10:00', 'b'),
        row('b', 'garmin', '10:00', 'c'),
        row('c', 'whoop', '10:00', 'a', { averageHr: 150 })
      ])
    ).toEqual({ issues: ['cycle', 'cycle', 'cycle'], links: { a: 'c', b: 'c', c: null } })
  })

  it('holds back a workout that would show an activity twice', () => {
    const ride = { type: 'Ride', title: 'Ride', durationSec: 3600, distanceMeters: 30_000 }
    const plan = (hidden: object, time = '12:00') =>
      deduplicationService.planDuplicateRepair([
        row('garmin', 'garmin', '10:00', undefined, ride),
        row('first', 'intervals', '10:00', 'garmin', ride),
        row('second', 'intervals', time, 'garmin', { ...ride, ...hidden })
      ])

    // One source holds the same ride twice, once with a start in the wrong time zone.
    expect(plan({ durationSec: 3602 })).toMatchObject({ toShow: [], held: ['second'] })
    // A second ride of that day.
    expect(plan({ durationSec: 3480, distanceMeters: 27_500 })).toMatchObject({
      toShow: ['second'],
      held: []
    })
    // No link, and nothing that deduplication would match, but the time is taken already.
    expect(
      deduplicationService.planDuplicateRepair([
        row('whole', 'strava', '10:00', undefined, { ...ride, title: 'Brick' }),
        row('part', 'garmin', '10:35', null, { type: 'Run', title: 'Run', durationSec: 1200 })
      ])
    ).toMatchObject({ merges: [], toShow: [], held: ['part'] })
  })

  it('recognizes a double by its time zone shift, sport and distance or title', () => {
    const held = (shown: object, hidden: object, time: string) =>
      deduplicationService.planDuplicateRepair([
        row('visible', 'garmin', '05:00', undefined, shown),
        row('hidden', 'garmin', time, null, hidden)
      ]).held
    const ride = { type: 'Ride', title: 'Ride', durationSec: 3600, distanceMeters: 30_000 }
    expect(held(ride, ride, '10:30')).toEqual(['hidden'])
    expect(held(ride, ride, '10:45')).toEqual(['hidden'])
    expect(held(ride, ride, '10:15')).toEqual([])
    const at = (time: string) => ({ date: new Date(`2026-12-20T${time}Z`) })
    expect(held(ride, { ...ride, ...at('19:01:36') }, '19:01')).toEqual(['hidden'])
    expect(held(ride, { ...ride, ...at('18:03:00') }, '18:03')).toEqual([])
    expect(held(ride, { ...ride, distanceMeters: null }, '10:00')).toEqual(['hidden'])

    const yoga = { type: 'Yoga', title: 'Yoga', durationSec: 3600 }
    const strength = { type: 'Strength', title: 'Strength', durationSec: 3600 }
    expect(held(strength, yoga, '10:00')).toEqual([])
    expect(held(strength, { ...strength, title: 'Legs' }, '10:00')).toEqual([])
    expect(held(strength, strength, '10:00')).toEqual(['hidden'])
    // A hand-logged entry with an approximate time, as in areDuplicates.
    expect(
      deduplicationService.planDuplicateRepair([
        row('run', 'garmin', '10:00', undefined, { type: 'Run', title: 'Run' }),
        row('logged', 'manual', '10:00', null, strength)
      ])
    ).toMatchObject({ toShow: ['logged'], held: [] })
  })

  it('does not hold back what only a broken record covers', () => {
    const day = 24 * 60 * 60
    const held = (record: object) =>
      deduplicationService.planDuplicateRepair([
        row('record', 'garmin', '00:00', undefined, { type: 'Run', title: 'Long', ...record }),
        row('run', 'garmin', '10:00', null, { type: 'Run', title: 'Run', durationSec: 900 })
      ]).held
    expect(held({ durationSec: 50 * day, distanceMeters: 40_000 })).toEqual([])
    expect(held({ durationSec: 50 * day, distanceMeters: 5_000_000 })).toEqual([])
    expect(held({ durationSec: day, distanceMeters: null })).toEqual([])
    // A 24-hour race, and a session of normal length without a distance
    expect(held({ durationSec: day, distanceMeters: 120_000 })).toEqual(['run'])
    expect(held({ durationSec: 11 * 3600 })).toEqual(['run'])
    // With both hidden, the run is shown and the record is not, whichever has more data
    const plan = deduplicationService.planDuplicateRepair([
      row('record', 'garmin', '00:00', null, { durationSec: 50 * day, averageHr: 120 }),
      row('run', 'garmin', '10:00', null, { durationSec: 900 })
    ])
    expect(plan).toMatchObject({ toShow: ['run'], held: ['record'] })
  })

  it('checks the other steps again after it held one back', () => {
    const part = (id: string, time: string, type: string, durationSec: number) => {
      const extra = { type, title: type, durationSec }
      return [
        row(id, 'garmin', time, `${id}-copy`, {
          ...extra,
          rawJson: { parentSummaryId: 'garmin-whole' }
        }),
        row(`${id}-copy`, 'strava', time, id, extra)
      ]
    }
    const rows = [
      row('whole', 'garmin', '10:00', undefined, { type: 'Multisport', durationSec: 7800 }),
      ...part('swim', '10:00', 'Swim', 1500),
      ...part('bike', '10:25', 'Ride', 3900),
      ...part('run', '11:30', 'Run', 2400),
      row('overlap', 'garmin', '10:05', undefined, {
        type: 'Yoga',
        title: 'Yoga',
        durationSec: 1200
      })
    ]
    for (const order of [rows, [...rows].reverse()]) {
      const plan = deduplicationService.planDuplicateRepair(order)
      expect(plan).toMatchObject({ merges: [], toShow: [] })
      expect([...plan.held].sort()).toEqual(['bike', 'run', 'swim'])
    }
  })

  it('does not hold back what the athlete separated, also when it was in a cycle', () => {
    for (const [a, b, c] of [
      [['c'], [], []],
      [[], ['c'], []],
      [[], [], ['b']]
    ]) {
      expect(
        deduplicationService.planDuplicateRepair([
          row('a', 'garmin', '10:00', 'b', { separatedFromIds: a, averageHr: 150 }),
          row('b', 'strava', '10:00', 'a', { separatedFromIds: b }),
          row('c', 'garmin', '10:00', undefined, { separatedFromIds: c })
        ])
      ).toMatchObject({ merges: [{ bestWorkoutId: 'a', toDelete: ['b'] }], held: [] })
    }
  })

  it('shows every piece of a series, however equal they are', () => {
    const times = ['10:00', '10:10', '10:20', '10:30', '10:40', '10:50', '11:00']
    const pieces = times.map((time, i) =>
      row(`p${i}`, 'garmin', time, i ? 'p0' : undefined, { distanceMeters: 2000 })
    )
    const later = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']
    const plan = deduplicationService.planDuplicateRepair(pieces)
    expect(plan.held).toEqual([])
    expect([...plan.toShow].sort()).toEqual(later)

    const half = { type: 'Indoor Cycling', title: 'Indoor Cycling', durationSec: 1800 }
    expect(
      deduplicationService.planDuplicateRepair([
        row('first', 'garmin', '10:00', undefined, half),
        row('second', 'garmin', '10:30', 'first', half)
      ])
    ).toMatchObject({ toShow: ['second'], held: [] })
  })

  it('shows the copy with more data if two hidden ones double each other', () => {
    const ride = { type: 'Ride', title: 'Ride', durationSec: 3600, distanceMeters: 30_000 }
    const rows = [
      row('g1', 'garmin', '10:00', 's1', ride),
      row('s1', 'strava', '10:00', 'g1', ride),
      row('g2', 'garmin', '15:00', 's2', { ...ride, averageHr: 150 }),
      row('s2', 'strava', '15:00', 'g2', ride)
    ]
    for (const order of [rows, [...rows].reverse()]) {
      expect(deduplicationService.planDuplicateRepair(order)).toMatchObject({
        merges: [{ bestWorkoutId: 'g2', toDelete: ['s2'] }],
        held: ['g1']
      })
    }
  })

  it('shows a workout without a usable link only if no copy of it is visible', async () => {
    expect(await repair([row('a', 'strava', '10:00', null)])).toEqual({
      issues: ['no_link'],
      links: { a: null }
    })
    expect(await repair([row('a', 'strava', '10:00', 'of-another-account')])).toEqual({
      issues: ['foreign_link'],
      links: { a: null }
    })
    // The visible copy stays, even if the hidden one has more data.
    expect(
      await repair([
        row('a', 'garmin', '10:00', null, { averageHr: 150 }),
        row('b', 'strava', '10:00')
      ])
    ).toEqual({ issues: ['no_link'], links: { a: 'b', b: null } })
  })

  it('separates recordings that were merged, with their copies', async () => {
    expect(
      await repair([
        row('a', 'garmin', '14:20', 'b'),
        row('copy-a', 'strava', '14:20', 'b'),
        row('b', 'garmin', '14:33')
      ])
    ).toEqual({
      issues: Array(2).fill('separate_recording'),
      links: { a: null, 'copy-a': 'a', b: null }
    })
    expect(
      await repair([
        row('a', 'garmin', '14:20', 'copy-a'),
        row('b', 'garmin', '14:33', 'copy-a'),
        row('copy-a', 'strava', '14:20')
      ])
    ).toMatchObject({ links: { a: 'copy-a', b: null, 'copy-a': null } })
  })

  it('leaves healthy groups and merges made by hand alone', async () => {
    const rows = [
      row('a', 'garmin', '10:00'),
      row('b', 'strava', '10:00', 'a'),
      row('c', 'whoop', '10:00', 'b'),
      row('by-hand', 'garmin', '18:00', 'a'),
      row('visible', 'garmin', '12:00')
    ]
    expect(deduplicationService.planDuplicateRepair(rows)).toEqual({
      issues: [],
      merges: [],
      toShow: [],
      held: []
    })
    // The same when the workout it was merged into needs a repair.
    expect(
      await repair([
        row('a', 'garmin', '10:00', 'b'),
        row('b', 'strava', '10:00', 'a'),
        row('by-hand', 'garmin', '18:00', 'b')
      ])
    ).toEqual({ issues: ['cycle', 'cycle'], links: { a: null, b: 'a', 'by-hand': 'b' } })
  })

  it('keeps copies apart that the athlete separated', async () => {
    expect(
      await repair([
        row('a', 'garmin', '10:00', null, { separatedFromIds: ['b'] }),
        row('b', 'strava', '10:00')
      ])
    ).toMatchObject({ links: { a: null, b: null } })
  })

  it('shows the parts of a multisession file and hides the whole copy', async () => {
    const part = (n: number, time: string, duplicateOf: string) =>
      row(`part-${n}`, 'fit_file', time, duplicateOf, {
        externalId: n === 1 ? 'tri.fit' : `tri.fit_session_${n}`,
        durationSec: 1500
      })
    expect(
      await repair([
        part(1, '10:00', 'whole'),
        part(2, '10:26', 'whole'),
        row('whole', 'garmin', '10:00', 'part-1', { durationSec: 3060 })
      ])
    ).toMatchObject({ links: { 'part-1': null, 'part-2': null, whole: 'part-1' } })
  })
})

describe('deduplicationService with a whole copy of a split FIT file (CW-1137)', () => {
  const minutes = (n: number) => new Date(Date.UTC(2026, 4, 3, 8, n))
  const leg = (n: number, type: string, start: number, length: number, extra = {}) => ({
    id: `leg-${n}`,
    source: 'fit_file',
    externalId: n === 1 ? 'tri.fit' : `tri.fit_session_${n}`,
    title: 'tri',
    type,
    date: minutes(start),
    durationSec: length * 60,
    plannedWorkoutId: 'planned-existing',
    isDuplicate: false,
    duplicateOf: null,
    ...extra
  })
  const whole = (extra = {}) => ({
    ...leg(9, 'Ride', 0, 48),
    id: 'whole',
    source: 'strava',
    externalId: 'strava-1',
    title: 'Morning Ride',
    // Outranks every leg.
    averageHr: 150,
    averageWatts: 200,
    normalizedPower: 210,
    tss: 60,
    distanceMeters: 20000,
    streams: { id: 'stream-whole' },
    exercises: [{ id: 'exercise' }],
    ...extra
  })
  const brick = () => [leg(1, 'Ride', 0, 25), leg(2, 'Run', 26, 22)]

  async function runUntilStable(rows: Record<string, any>[]) {
    const { tx } = installTransactionDouble({
      liveWorkoutIds: rows.map((row) => row.id),
      duplicateHasStreams: true
    })
    const set = (row: any, data: any) => Object.assign(row, data)
    tx.workout.update = vi.fn(async ({ where, data }: any) =>
      set(
        rows.find((row) => row.id === where.id),
        data
      )
    ) as any
    ;(tx.workout as any).updateMany = vi.fn(async ({ where, data }: any) =>
      rows
        .filter((r) => where.id.in.includes(r.id) && where.duplicateOf.in.includes(r.duplicateOf))
        .forEach((row) => set(row, data))
    )
    let runs = 0
    for (; runs < 5; runs++) {
      const groups = deduplicationService.findDuplicateGroups(structuredClone(rows))
      if (groups.length === 0) break
      for (const group of groups) await deduplicationService.mergeDuplicateGroup(group)
    }
    const visible = rows
      .filter((row) => !row.isDuplicate)
      .map((row) => row.id)
      .sort()
    return { tx, runs, visible }
  }

  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ]

  it.each(orders)('hides the whole copy and keeps both legs (order %s %s %s)', async (...order) => {
    const all = [...brick(), whole()]
    const rows = order.map((index) => all[index]!)
    const { tx, runs, visible } = await runUntilStable(rows)

    expect(visible).toEqual(['leg-1', 'leg-2'])
    expect(runs).toBe(1)
    // Values of the whole activity must not end up on one part of it.
    const ride = rows.find((row) => row.id === 'leg-1') as any
    expect(ride).not.toHaveProperty('tss')
    expect(ride).not.toHaveProperty('distanceMeters')
    expect(tx.workoutStream.update).not.toHaveBeenCalled()
    expect(tx.workoutStreamV2.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workoutId: { in: [] } } })
    )
    expect(tx.workoutExercise.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    [
      'a copy of two legs',
      [leg(1, 'Swim', 0, 20), leg(2, 'Ride', 21, 60), leg(3, 'Run', 82, 25)],
      { date: minutes(21), durationSec: 85 * 60, distanceMeters: 35_000 }
    ],
    [
      'a whole copy that starts a bit late',
      [leg(1, 'Run', 0, 7), leg(2, 'Ride', 7, 60), leg(3, 'Run', 67, 25)],
      { date: minutes(4), durationSec: 88 * 60, distanceMeters: 35_500 }
    ]
  ])('never shows %s next to a leg', async (_, legs, extra) => {
    Object.assign(legs[1]!, { distanceMeters: 30_000, averageWatts: 200, averageHr: 150 })
    const copy = whole({ ...extra, averageWatts: null, streams: null, exercises: [] })
    const { visible } = await runUntilStable([...legs, copy])
    expect(visible).toEqual(['leg-1', 'leg-2', 'leg-3'])
  })

  it('links a copy to the later leg that it starts with, not to the first one', async () => {
    const rows: Record<string, any>[] = [
      leg(1, 'Other', 0, 7),
      leg(2, 'VirtualRide', 7, 65),
      whole({ date: minutes(7), durationSec: 71 * 60, distanceMeters: 0 })
    ]
    const { runs, visible } = await runUntilStable(rows)
    expect(visible).toHaveLength(2)
    expect(visible).toContain('leg-1')
    expect(rows.find((row) => row.isDuplicate)!.duplicateOf).not.toBe('leg-1')
    expect(runs).toBe(1)
  })

  describe('sent by Garmin as one activity plus its parts (CW-1178)', () => {
    const part = (n: number, type: string, start: number, length: number, extra = {}) =>
      leg(n, type, start, length, {
        id: `part-${n}`,
        source: 'garmin',
        externalId: `90${n}`,
        rawJson: { parentSummaryId: 900 },
        ...extra
      })
    const parent = (extra = {}) =>
      whole({
        id: 'parent',
        source: 'garmin',
        externalId: '900',
        type: 'Other',
        // Garmin's own total can differ from the sum of the parts.
        durationSec: 55 * 60,
        rawJson: { isParent: true },
        ...extra
      })
    const parts = () => [part(1, 'Swim', 0, 10), part(2, 'Ride', 12, 20), part(3, 'Run', 33, 15)]

    it.each([
      ['first', () => [parent(), ...parts()]],
      ['last', () => [...parts(), parent()]]
    ])('hides the whole and keeps the parts when it is listed %s', async (_, rows) => {
      const { runs, visible } = await runUntilStable(rows())
      expect(visible).toEqual(['part-1', 'part-2', 'part-3'])
      expect(runs).toBe(1)
    })

    it('keeps the whole when no part arrived, or only one', async () => {
      expect((await runUntilStable([parent()])).visible).toEqual(['parent'])
      const { visible } = await runUntilStable([parent(), part(1, 'Swim', 0, 10)])
      expect(visible).toEqual(['parent', 'part-1'])
    })

    describe('with a part that arrives later', () => {
      const race = (extra = {}) => parent({ durationSec: 180 * 60, ...extra })
      const legs = () => [
        part(1, 'Swim', 0, 28, { tss: 20 }),
        part(2, 'Ride', 31, 88),
        part(3, 'Run', 121, 58)
      ]

      it.each([0, 1, 2])('keeps the whole until part %i is there', async (missing) => {
        const all = legs()
        const late = all[missing]!
        const rows = [race({ tss: null }), ...all.filter((row) => row !== late)]
        expect((await runUntilStable(rows)).visible).toEqual(['parent'])
        // The whole does not take over the load of one part.
        expect(rows[0]).toMatchObject({ tss: null })

        const { visible } = await runUntilStable([...rows, late])
        expect(visible).toEqual(['part-1', 'part-2', 'part-3'])
      })

      it('links all parts to the planned triathlon once the whole is hidden', async () => {
        const linkLegs = vi.spyOn(linking, 'linkLegsToMultisportPlan').mockResolvedValue(null)
        try {
          vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
          const rows = [race(), ...legs()].map((row) => ({ ...row, plannedWorkoutId: null }))
          await runUntilStable(rows)
          expect(linkLegs).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ id: 'part-1', plannedWorkoutId: null })
          )
        } finally {
          linkLegs.mockRestore()
        }
      })

      it('hides copies of the parts too, and joins a visible copy of the whole', async () => {
        const [swim, ride] = legs()
        const swimCopy = { ...swim!, id: 'copy', source: 'strava', externalId: 's1', rawJson: {} }
        const rows = [race(), swim!, ride!, swimCopy, whole({ durationSec: 180 * 60 })]
        const { visible, runs } = await runUntilStable(rows)
        expect(visible).toHaveLength(1)
        expect(['parent', 'whole']).toContain(visible[0])
        expect(runs).toBeLessThan(4)
      })

      it('shows the parts when a long pause leaves a gap between them', async () => {
        const [swim, ride] = legs()
        const rows = [race(), swim!, ride!, part(3, 'Run', 121 + 40, 58)]
        expect((await runUntilStable(rows)).visible).toEqual(['part-1', 'part-2', 'part-3'])
      })

      it('leaves a whole alone that was hidden behind its first part before', async () => {
        const [swim, ride] = legs()
        const rows = [race({ isDuplicate: true, duplicateOf: 'part-1' }), swim!, ride!]
        expect(await runUntilStable(rows)).toMatchObject({ runs: 0, visible: ['part-1', 'part-2'] })
      })
    })

    it('hides the whole of another provider too, and leaves other activities alone', async () => {
      const other = part(7, 'Run', 300, 30, { id: 'other', externalId: '777', rawJson: {} })
      const { visible } = await runUntilStable([whole(), parent(), ...parts(), other])
      expect(visible).toEqual(['other', 'part-1', 'part-2', 'part-3'])
    })

    it('hides a copy of the whole whose length fits Garmin, not the sum of the parts', async () => {
      const copy = whole({ durationSec: 55 * 60 })
      const { visible } = await runUntilStable([copy, parent(), ...parts()])
      expect(visible).toEqual(['part-1', 'part-2', 'part-3'])
    })

    it('leaves a copy of one long part with that part', async () => {
      const rows = [
        parent({ durationSec: 250 * 60 }),
        part(1, 'Run', 0, 8),
        part(2, 'Ride', 10, 240),
        whole({ date: minutes(10), durationSec: 240 * 60 })
      ]
      await runUntilStable(rows)
      const copies = rows.filter((row) => ['part-2', 'whole'].includes(row.id))
      expect(copies.filter((row) => !row.isDuplicate)).toHaveLength(1)
      expect(copies.find((row) => row.isDuplicate)).toMatchObject({
        duplicateOf: copies.find((row) => !row.isDuplicate)!.id
      })
    })

    it('plans to show parts again that were merged with each other', () => {
      const runs = [part(1, 'Run', 0, 20), part(2, 'Run', 21, 20)]
      Object.assign(runs[0]!, { isDuplicate: true, duplicateOf: 'part-2' })
      const plan = deduplicationService.planDuplicateRepair(runs)
      expect(plan.issues).toEqual([{ id: 'part-1', issue: 'separate_recording' }])
      expect(plan.toShow).toEqual(['part-1'])
    })

    it('plans to show parts again that were merged into the whole', () => {
      const hidden = { isDuplicate: true, duplicateOf: 'parent' }
      const rows = [
        parent({ durationSec: 41 * 60, type: 'Run' }),
        part(1, 'Run', 0, 20, hidden),
        part(2, 'Run', 21, 20, hidden)
      ]
      const plan = deduplicationService.planDuplicateRepair(rows)
      expect(plan.issues.map(({ id }) => id).sort()).toEqual(['part-1', 'part-2'])
      expect(plan.merges).toHaveLength(1)
      expect(plan.merges[0]).toMatchObject({ bestWorkoutId: 'part-1', toDelete: ['parent'] })
    })
  })

  it('shows a leg again that an earlier run hid behind the whole copy', async () => {
    const [ride, run] = brick()
    const rows = [{ ...ride!, isDuplicate: true, duplicateOf: 'whole' }, run!, whole()]
    expect((await runUntilStable(rows)).visible).toEqual(['leg-1', 'leg-2'])
  })

  it('shows every hidden leg again when only some were hidden', async () => {
    const hidden = { isDuplicate: true, duplicateOf: 'whole' }
    const rows = [
      leg(1, 'Swim', 0, 8, hidden),
      leg(2, 'Ride', 9, 20, hidden),
      leg(3, 'Run', 30, 18),
      whole()
    ]
    const { visible, runs } = await runUntilStable(rows)
    expect(visible).toEqual(['leg-1', 'leg-2', 'leg-3'])
    expect(runs).toBe(1)
  })

  it.each(orders)(
    'leaves a whole copy visible that was separated (order %s %s %s)',
    async (...order) => {
      const all = [...brick(), whole({ separatedFromIds: ['leg-1'] })]
      const { visible, runs } = await runUntilStable(order.map((index) => all[index]!))
      expect(visible).toEqual(['leg-1', 'leg-2', 'whole'])
      expect(runs).toBe(0)
    }
  )

  it('leaves a whole copy alone that all legs were merged into', async () => {
    const rows = [
      ...brick().map((row) => ({ ...row, isDuplicate: true, duplicateOf: 'whole' })),
      whole()
    ]
    expect(await runUntilStable(rows)).toMatchObject({ runs: 0, visible: ['whole'] })
  })

  const linkTo = (id: string | null) => ({ isDuplicate: id !== null, duplicateOf: id })
  const copyOf = (row: any, extra = {}) => ({
    ...row,
    id: `copy-${row.id}`,
    source: 'garmin',
    externalId: `garmin-${row.id}`,
    ...extra
  })

  it.each([
    ['each leg to another copy', 'whole-2', 'whole'],
    ['both legs to the hidden copy', 'whole', 'whole']
  ])('leaves legs alone that a chain links to one visible copy (%s)', async (_name, ride, run) => {
    const rows = [
      leg(1, 'Ride', 0, 25, linkTo(ride)),
      leg(2, 'Run', 26, 22, linkTo(run)),
      whole(linkTo('whole-2')),
      whole({ id: 'whole-2', externalId: 'strava-2' })
    ]
    expect(await runUntilStable(rows)).toMatchObject({ runs: 0, visible: ['whole-2'] })
  })

  it('shows legs again that a chain hid while another leg stayed visible', async () => {
    const rows = [
      leg(1, 'Swim', 0, 8),
      leg(2, 'Ride', 9, 20, linkTo('whole')),
      leg(3, 'Run', 30, 18, linkTo('whole')),
      whole(linkTo('whole-2')),
      whole({ id: 'whole-2', externalId: 'strava-2' })
    ]
    const { visible, runs } = await runUntilStable(rows)
    expect(visible).toEqual(['leg-1', 'leg-2', 'leg-3'])
    expect(runs).toBe(1)
  })

  it('counts each part once whatever links earlier runs left', async () => {
    let seed = 7
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    const pick = <T>(items: T[]) => items[random(items.length)]!
    const failures: string[] = []

    for (let i = 0; i < 2000; i++) {
      const legs = pick([
        [leg(1, 'Ride', 0, 25), leg(2, 'Run', 26, 22)],
        [leg(1, 'Swim', 0, 8), leg(2, 'Ride', 9, 20), leg(3, 'Run', 30, 18)]
      ])
      const copies = [whole(), whole({ id: 'whole-2', externalId: 'strava-2' })]
      const legCopies = legs.filter(() => random(3) === 0).map((row) => copyOf(row))
      const rows: any[] = [...legs, ...copies, ...legCopies]
      for (const row of rows) {
        const targets = copies.includes(row)
          ? rows
          : [...copies, ...rows.filter((r) => r.type === row.type && !copies.includes(r))]
        const target = random(3) === 0 ? null : pick(targets.filter((r) => r !== row)).id
        // A few points of score decide which copy of a part wins.
        Object.assign(row, linkTo(target), { maxHr: pick([0, 170]), calories: pick([0, 500]) })
      }
      rows.sort(() => random(3) - 1)
      const before = rows.map((row) => `${row.id}>${row.duplicateOf}`).join(' ')

      const { visible, runs } = await runUntilStable(rows)
      const counts = legs.map(
        ({ id }) => visible.filter((v) => v === id || v === `copy-${id}` || /^whole/.test(v)).length
      )
      if (runs === 5 || counts.some((count) => count !== 1)) {
        failures.push(`${before} => ${visible} (${runs} runs)`)
      }
    }

    expect(failures).toEqual([])
  })

  it('counts each part once with copies of the legs and two whole copies', async () => {
    const rows = [
      whole(),
      ...brick().map((row) => copyOf(row)),
      ...brick(),
      whole({ id: 'whole-2', source: 'intervals', externalId: 'i1' })
    ]
    expect((await runUntilStable(rows)).visible).toEqual(['copy-leg-1', 'copy-leg-2'])
  })

  it('matches a whole copy that is shifted by whole hours, if the sport fits', async () => {
    const date = minutes(120)
    expect((await runUntilStable([...brick(), whole({ date })])).visible).toEqual([
      'leg-1',
      'leg-2'
    ])
    expect((await runUntilStable([...brick(), whole({ date, type: 'Yoga' })])).visible).toContain(
      'whole'
    )
  })

  it.each([
    ['another start', { date: minutes(45) }],
    ['another length', { durationSec: 100 * 60 }]
  ])('does not treat a workout with %s as a whole copy', (_name, extra) => {
    expect(deduplicationService.coversAllLegs(whole(extra), brick())).toBe(false)
  })

  it('still pairs a copy of a long leg with that leg when the other leg is short', () => {
    const legs = [leg(1, 'Ride', 0, 120), leg(2, 'Run', 121, 3)]
    const groups = deduplicationService.findDuplicateGroups([
      ...legs,
      whole({ durationSec: 120 * 60 })
    ])
    expect(groups).toMatchObject([{ bestWorkoutId: 'whole', toDelete: ['leg-1'] }])
    expect(groups[0]).not.toHaveProperty('wholeCopyIds')
  })
})

describe('deduplicationService merge transaction (CW-310)', () => {
  const startError = () =>
    Object.assign(
      new Error('Transaction API error: Unable to start a transaction in the given time.'),
      { code: 'P2028' }
    )
  const merged = { deletedCount: 1, keptCount: 1 }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('retries with growing delays when the transaction cannot start, and finishes the run', async () => {
    const { workoutUpdate } = installTransactionDouble({ liveWorkoutIds: ['a', 'b', 'c', 'd'] })
    vi.mocked(prisma.$transaction as any)
      .mockRejectedValueOnce(startError())
      .mockRejectedValueOnce(startError())
    const timeout = vi.spyOn(globalThis, 'setTimeout')

    const run = (async () => [
      await deduplicationService.mergeDuplicateGroup(buildGroup('a', 'b')),
      await deduplicationService.mergeDuplicateGroup(buildGroup('c', 'd'))
    ])()
    await vi.runAllTimersAsync()

    expect(await run).toEqual([merged, merged])
    expect(prisma.$transaction).toHaveBeenCalledTimes(4)
    // Two writes per group: nothing was written by the attempts that did not start.
    expect(workoutUpdate).toHaveBeenCalledTimes(4)
    const delays = timeout.mock.calls.map(([, ms]) => ms!)
    expect(delays).toHaveLength(2)
    expect(delays[1]).toBeGreaterThan(delays[0]!)
  })

  it('surfaces the error when the transaction can never start', async () => {
    installTransactionDouble({ liveWorkoutIds: ['a', 'b'] })
    vi.mocked(prisma.$transaction as any).mockImplementation(async () => {
      throw startError()
    })
    const run = deduplicationService.mergeDuplicateGroup(buildGroup('a', 'b'))
    const check = expect(run).rejects.toThrow('Unable to start a transaction')
    await vi.runAllTimersAsync()
    await check
    expect(prisma.$transaction).toHaveBeenCalledTimes(4)
  })

  it('does not repeat a transaction that failed after it started', async () => {
    installTransactionDouble({ liveWorkoutIds: ['a', 'b'] })
    vi.mocked(prisma.$transaction as any).mockRejectedValue(
      Object.assign(new Error('Transaction API error: Transaction already closed'), {
        code: 'P2028'
      })
    )
    await expect(deduplicationService.mergeDuplicateGroup(buildGroup('a', 'b'))).rejects.toThrow(
      'already closed'
    )
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
  })

  it('merges many groups through a pool with a single connection', async () => {
    const ids = Array.from({ length: 200 }, (_, i) => i)
    const { tx } = installTransactionDouble({
      liveWorkoutIds: ids.flatMap((i) => [`best-${i}`, `dup-${i}`])
    })
    let inUse = 0
    const readDuplicates = vi.mocked(prisma.workout.findMany).getMockImplementation() as any
    const withConnection = async (work: () => Promise<any>) => {
      if (inUse > 0) throw startError()
      inUse += 1
      try {
        return await work()
      } finally {
        inUse -= 1
      }
    }
    // A query outside the transaction while it is open would need a second connection.
    vi.mocked(prisma.workout.findMany).mockImplementation(((args: any) =>
      withConnection(() => readDuplicates(args))) as any)
    vi.mocked(prisma.$transaction as any).mockImplementation((callback: any) =>
      withConnection(() => callback(tx))
    )
    const score = vi.spyOn(deduplicationService, 'calculateCompletenessScore')
    const inUseWhileScoring: number[] = []
    score.mockImplementation(() => {
      inUseWhileScoring.push(inUse)
      return 1
    })

    for (const i of ids) {
      const result = await deduplicationService.mergeDuplicateGroup(
        buildGroup(`best-${i}`, `dup-${i}`)
      )
      expect(result).toEqual(merged)
    }

    expect(prisma.$transaction).toHaveBeenCalledTimes(200)
    expect(inUseWhileScoring).toEqual(ids.map(() => 0))
    expect(prisma.$transaction).toHaveBeenLastCalledWith(expect.any(Function), {
      maxWait: expect.any(Number),
      timeout: expect.any(Number)
    })
  })
})

describe('deduplicationService.mergeDuplicateGroup after an unlink', () => {
  beforeEach(() => vi.clearAllMocks())

  it('neither transfers nor matches a link, and keeps the unlink on the winner', async () => {
    const unlinkedAt = new Date('2026-03-09T12:00:00Z')
    const double = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      {
        id: 'duplicate-1',
        plannedWorkoutId: 'planned-existing',
        autoLinkDisabledAt: unlinkedAt,
        streams: null
      }
    ] as any)
    const match = vi.spyOn(deduplicationService, 'findProposedLink')
    const group = buildGroup('best-1', 'duplicate-1')
    group.workouts[0]!.plannedWorkoutId = null

    await deduplicationService.mergeDuplicateGroup(group as any)

    expect(match).not.toHaveBeenCalled()
    expect(double.tx.plannedWorkout.update).not.toHaveBeenCalled()
    const [{ data }] = double.workoutUpdate.mock.calls[0] as any
    expect(data.autoLinkDisabledAt).toEqual(unlinkedAt)
    expect(data).not.toHaveProperty('plannedWorkoutId')
    match.mockRestore()
  })

  it('keeps the unlink of the winner on the copies it hides', async () => {
    const unlinkedAt = new Date('2026-03-09T12:00:00Z')
    const double = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    const group = buildGroup('best-1', 'duplicate-1')
    Object.assign(group.workouts[0]!, { plannedWorkoutId: null, autoLinkDisabledAt: unlinkedAt })

    await deduplicationService.mergeDuplicateGroup(group as any)

    expect(double.workoutUpdate).toHaveBeenCalledWith({
      where: { id: 'duplicate-1' },
      data: { isDuplicate: true, duplicateOf: 'best-1', autoLinkDisabledAt: unlinkedAt }
    })
  })

  it('moves the manual plan marker together with other edits when a copy becomes primary', async () => {
    const double = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    const donor = {
      id: 'duplicate-1',
      plannedWorkoutId: 'planned-1',
      manuallyEditedFields: ['plannedWorkoutId', 'tss'],
      tss: 65,
      trainingLoad: 65,
      streams: null
    }
    vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where, select }: any) =>
      where.autoLinkDisabledAt
        ? []
        : [
            {
              ...donor,
              manuallyEditedFields: select.manuallyEditedFields
                ? donor.manuallyEditedFields
                : undefined
            }
          ]) as any)
    const group = buildGroup('best-1', 'duplicate-1', donor)
    Object.assign(group.workouts[0]!, { plannedWorkoutId: null, manuallyEditedFields: ['title'] })
    await deduplicationService.mergeDuplicateGroup(group)
    const [{ data }] = double.workoutUpdate.mock.calls[0] as any
    expect(data.plannedWorkoutId).toBe('planned-1')
    expect(data.manuallyEditedFields.sort()).toEqual([
      'plannedWorkoutId',
      'title',
      'trainingLoad',
      'tss'
    ])
  })

  it('keeps a manual link of a copy and lifts the unlink of the winner', async () => {
    const double = installTransactionDouble({ liveWorkoutIds: ['best-1', 'duplicate-1'] })
    vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
      where.autoLinkDisabledAt
        ? []
        : [{ id: 'duplicate-1', plannedWorkoutId: 'planned-1', streams: null }]) as any)
    const group = buildGroup('best-1', 'duplicate-1')
    Object.assign(group.workouts[0]!, { plannedWorkoutId: null, autoLinkDisabledAt: new Date() })

    await deduplicationService.mergeDuplicateGroup(group as any)

    const [{ data }] = double.workoutUpdate.mock.calls[0] as any
    expect(data).toMatchObject({ plannedWorkoutId: 'planned-1', autoLinkDisabledAt: null })
  })
})

describe('deduplicationService.hasUnlinkedCopy', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 4, 3, 8, minute))
  const copy = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    source: id,
    externalId: id,
    title: null,
    type: 'Ride',
    date: at(0),
    durationSec: 3600,
    isDuplicate: false,
    duplicateOf: null,
    autoLinkDisabledAt: null,
    ...overrides
  })
  const unlinked = { autoLinkDisabledAt: at(90) }
  const check = (...workouts: any[]) => deduplicationService.hasUnlinkedCopy(workouts, 'strava')

  it('finds a likely duplicate that was unlinked, in either order', () => {
    expect(check(copy('garmin', unlinked), copy('strava'))).toBe(true)
    expect(check(copy('strava'), copy('garmin', unlinked))).toBe(true)
  })

  it('ignores copies that were not unlinked and other activities that were', () => {
    expect(check(copy('garmin'), copy('strava'))).toBe(false)
    expect(check(copy('strava', unlinked))).toBe(false)
    expect(check(copy('garmin', { ...unlinked, date: at(300) }), copy('strava'))).toBe(false)
  })

  it('finds an unlinked workout it is already merged with', () => {
    const hidden = { isDuplicate: true, duplicateOf: 'garmin' }
    expect(check(copy('garmin', unlinked), copy('strava', hidden))).toBe(true)
    // Merged by hand although the times are far apart.
    expect(check(copy('garmin', { ...unlinked, date: at(900) }), copy('strava', hidden))).toBe(true)
    expect(
      check(copy('garmin'), copy('strava', hidden), copy('intervals', { ...hidden, ...unlinked }))
    ).toBe(true)
  })

  it('tells the parts of a multisession file apart', () => {
    const leg = (id: string, n: number, type: string, minute: number, minutes: number) =>
      copy(id, {
        source: 'fit_file',
        externalId: n === 1 ? 'tri.fit' : `tri.fit_session_${n}`,
        type,
        date: at(minute),
        durationSec: minutes * 60
      })
    const run = { type: 'Run', date: at(26), durationSec: 22 * 60 }
    const bikeLeg = leg('leg-1', 1, 'Ride', 0, 25)
    const runLeg = leg('leg-2', 2, 'Run', 26, 22)

    expect(check(copy('strava', run), runLeg, { ...bikeLeg, ...unlinked })).toBe(false)
    expect(check(copy('strava', run), { ...runLeg, ...unlinked }, bikeLeg)).toBe(true)
  })
})

describe('DEDUPLICATE_WORKOUT_SELECT parity on merge (Finding 15)', () => {
  const project = (row: Record<string, any>) => {
    const out: Record<string, any> = {}
    for (const key of Object.keys(DEDUPLICATE_WORKOUT_SELECT)) {
      if (key in row) out[key] = row[key]
    }
    if ('streams' in row) out.streams = row.streams
    if (row.source === 'garmin' && row.rawJson?.parentSummaryId) {
      out.rawJson = { parentSummaryId: row.rawJson.parentSummaryId }
    }
    return out
  }

  const runMerge = async (rows: Record<string, any>[]) => {
    const workoutUpdates: Array<{ where: any; data: any }> = []
    vi.mocked(prisma.workout.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'dup-1', plannedWorkoutId: 'plan-1', streams: null }] as any)
      .mockResolvedValueOnce([] as any)
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn: any) =>
      fn({
        $queryRaw: vi.fn(async () => []),
        workout: {
          update: vi.fn(async (args: any) => {
            workoutUpdates.push(args)
          }),
          updateMany: vi.fn(async () => ({ count: 0 })),
          findMany: vi.fn(async () => [])
        },
        plannedWorkout: { update: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
        workoutStream: { findUnique: vi.fn(async () => null), update: vi.fn() },
        workoutStreamV2: {
          findUnique: vi.fn(async () => null),
          findFirst: vi.fn(async () => null),
          update: vi.fn()
        },
        workoutExercise: { count: vi.fn(async () => 0), updateMany: vi.fn() },
        personalBest: { updateMany: vi.fn(async () => ({ count: 0 })) },
        planAdherence: prisma.planAdherence
      })
    )
    vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValue(undefined as any)

    const groups = deduplicationService.findDuplicateGroups(rows)
    expect(groups).toHaveLength(1)
    await deduplicationService.mergeDuplicateGroup(groups[0]!)
    return { groups, workoutUpdates }
  }

  it('includes every MERGED_VALUE_FIELDS key and produces identical merge updates to full rows', async () => {
    for (const field of MERGED_VALUE_FIELDS) {
      expect(DEDUPLICATE_WORKOUT_SELECT).toHaveProperty(field, true)
    }

    const baseDate = new Date('2026-04-01T08:00:00Z')
    const makeFullPair = () => [
      {
        id: 'best-1',
        userId: 'user-1',
        source: 'intervals',
        externalId: 'int-1',
        date: baseDate,
        title: 'Morning Ride',
        type: 'Ride',
        durationSec: 3600,
        isDuplicate: false,
        duplicateOf: null,
        separatedFromIds: [],
        plannedWorkoutId: null,
        autoLinkDisabledAt: null,
        manuallyEditedFields: ['description'],
        completenessScore: 0,
        tss: 60,
        tssEstimate: 60,
        trainingLoad: null,
        intensity: null,
        kilojoules: null,
        trimp: null,
        averageWatts: 220,
        maxWatts: null,
        normalizedPower: 235,
        weightedAvgWatts: null,
        averageHr: 145,
        maxHr: null,
        averageCadence: null,
        maxCadence: null,
        averageSpeed: null,
        distanceMeters: 32000,
        elevationGain: null,
        calories: null,
        rpe: null,
        feel: null,
        description: '',
        notes: 'Felt strong on climbs',
        deviceName: null,
        exercises: [],
        oauthApp: null,
        streams: { id: 'stream-1', workoutId: 'best-1' },
        // Large blobs excluded from DEDUPLICATE_WORKOUT_SELECT:
        rawJson: { huge: 'x'.repeat(1000) },
        aiAnalysis: 'Long markdown analysis...',
        aiAnalysisJson: { summary: 'Long JSON' }
      },
      {
        id: 'dup-1',
        userId: 'user-1',
        source: 'strava',
        externalId: 'strava-1',
        date: baseDate,
        title: 'Morning Ride',
        type: 'Ride',
        durationSec: 3605,
        isDuplicate: false,
        duplicateOf: null,
        separatedFromIds: [],
        plannedWorkoutId: 'plan-1',
        autoLinkDisabledAt: null,
        manuallyEditedFields: [],
        completenessScore: 0,
        tss: 72,
        tssEstimate: null,
        trainingLoad: 74,
        intensity: 0.85,
        kilojoules: 790,
        trimp: 110,
        averageWatts: 218,
        maxWatts: 620,
        normalizedPower: 232,
        weightedAvgWatts: 230,
        averageHr: 146,
        maxHr: 178,
        averageCadence: 88,
        maxCadence: 112,
        averageSpeed: 8.9,
        distanceMeters: 32100,
        elevationGain: 450,
        calories: 840,
        rpe: 7,
        feel: 4,
        description: 'Should not overwrite manually edited description',
        notes: null,
        deviceName: 'Edge 1040',
        exercises: [],
        oauthApp: null,
        streams: null,
        rawJson: { huge: 'y'.repeat(1000) },
        aiAnalysis: 'Duplicate analysis...',
        aiAnalysisJson: { summary: 'Duplicate JSON' }
      }
    ]

    const fullResult = await runMerge(makeFullPair())
    const projectedResult = await runMerge(makeFullPair().map(project))

    expect(projectedResult.groups[0]!.bestWorkoutId).toBe(fullResult.groups[0]!.bestWorkoutId)
    expect(projectedResult.groups[0]!.toDelete).toEqual(fullResult.groups[0]!.toDelete)
    expect(projectedResult.workoutUpdates).toEqual(fullResult.workoutUpdates)
    // Verify specific merged values (including calculated TSS replacing estimated TSS, and
    // manuallyEditedFields protecting description).
    expect(projectedResult.workoutUpdates[0]!.data).toMatchObject({
      tss: 72,
      trainingLoad: 74,
      intensity: 0.85,
      kilojoules: 790,
      trimp: 110,
      maxWatts: 620,
      weightedAvgWatts: 230,
      maxHr: 178,
      averageCadence: 88,
      maxCadence: 112,
      averageSpeed: 8.9,
      elevationGain: 450,
      calories: 840,
      rpe: 7,
      feel: 4,
      deviceName: 'Edge 1040',
      plannedWorkoutId: 'plan-1'
    })
    expect(projectedResult.workoutUpdates[0]!.data.description).toBeUndefined()
  })
})

describe('deduplicationService with repeated uploads of one recording (CW-1373)', () => {
  const upload = (id: string, heartRate: number, extra: object = {}) => ({
    id,
    source: 'fit_file',
    type: 'Run',
    title: 'Run',
    date: new Date('2026-01-01T10:00:00Z'),
    durationSec: 3600,
    distanceMeters: 10000,
    isDuplicate: false,
    duplicateOf: null,
    recording: { heartRate, power: 0, track: 0, time: heartRate },
    ...extra
  })
  const track = { recording: { heartRate: 3600, power: 0, track: 3600, time: 3600 } }

  it('shows the one with the track, but not at the cost of the heart rate', () => {
    const best = (rows: any[]) => deduplicationService.findDuplicateGroups(rows)[0]!.bestWorkoutId
    const full = upload('full', 3600, { averageHr: 150, elevationGain: 100 })
    expect(best([full, upload('track', 0, track)])).toBe('track')
    const { recording } = track
    expect(best([full, upload('track', 0, { recording: { ...recording, heartRate: 0 } })])).toBe(
      'full'
    )
  })

  it('shows the full recording and not a poor one with the track, in any order', () => {
    const a = upload('a', 1, { averageHr: 150 })
    const b = upload('b', 3600, { averageHr: 150 })
    const c = upload('c', 1, { recording: { heartRate: 1, power: 0, track: 3600, time: 1 } })
    for (const rows of [
      [a, b, c],
      [b, a, c],
      [{ ...a, isDuplicate: true, duplicateOf: 'b' }, b, c]
    ]) {
      expect(deduplicationService.findDuplicateGroups(rows)[0]!.bestWorkoutId).toBe('b')
    }
  })

  it('goes by the summary when it does not know the recordings', () => {
    const [full, edited] = [
      upload('full', 0, { averageHr: 150 }),
      upload('edited', 0, { manuallyEditedFields: ['title'] })
    ].map(({ recording, ...rest }) => rest)
    const [group] = deduplicationService.findDuplicateGroups([full, edited])
    expect(group!.bestWorkoutId).toBe('full')
  })

  it('does not hide visible uploads behind one that was merged into another workout', () => {
    const garmin = {
      ...upload('x', 0),
      source: 'garmin',
      date: new Date('2026-01-01T16:00:00Z'),
      durationSec: 7200,
      distanceMeters: 20000
    }
    const merged = upload('c', 3600, { isDuplicate: true, duplicateOf: 'x' })
    const scored = { averageHr: 150 }
    const groups = deduplicationService.findDuplicateGroups([
      upload('a', 1, scored),
      upload('b', 1, scored),
      merged,
      garmin
    ])
    expect(groups.map((g) => g.bestWorkoutId)).toEqual(['a'])
  })

  it('keeps a choice that the athlete made', () => {
    const groups = deduplicationService.findDuplicateGroups([
      upload('a', 1, { averageHr: 150 }),
      upload('b', 3600, { isDuplicate: true, duplicateOf: 'a' }),
      { ...upload('s', 0), source: 'strava', isDuplicate: true, duplicateOf: 'a' }
    ])
    expect(groups).toEqual([])
  })
})

describe('deduplicationService with recordings of different sources (CW-1380)', () => {
  const none = { heartRate: 0, power: 0, track: 0, time: 0 }
  const full = { heartRate: 3600, power: 0, track: 3600, time: 3600 }
  const copy = (id: string, source: string, recording: object, extra: object = {}) => ({
    id,
    source,
    type: 'Run',
    title: 'Run',
    date: new Date('2026-01-01T10:00:00Z'),
    durationSec: 3600,
    distanceMeters: 10000,
    isDuplicate: false,
    duplicateOf: null,
    recording,
    ...extra
  })
  const summary = { averageHr: 150, elevationGain: 100, calories: 500 }
  const best = (...rows: any[]) =>
    deduplicationService.findDuplicateGroups(rows).map((g) => g.bestWorkoutId)

  it.each([
    ['no track', { ...full, track: 0 }],
    ['less than half of the samples', { ...full, heartRate: 1000, time: 1000 }],
    ['an empty recording', { ...none }]
  ])('prefers a fuller copy to one with %s', (_name, recording) => {
    const first = copy('garmin', 'garmin', recording, summary)
    expect(best(first, copy('strava', 'strava', full))).toEqual(['strava'])
  })

  it.each([
    ['a few samples less', { ...full, heartRate: 3000, time: 3000 }, {}],
    ['power that the copy lacks', { ...full, power: 3600, track: 0 }, {}],
    ['a correction by the athlete', none, { manuallyEditedFields: ['title'] }]
  ])('keeps the first one with %s', (_name, recording, extra) => {
    const first = copy('garmin', 'garmin', { ...recording }, { ...summary, ...extra })
    expect(best(first, copy('strava', 'strava', full))).toEqual(['garmin'])
  })

  it.each([
    ['is entered by hand', { source: 'manual' }, {}],
    ['stops earlier', { durationSec: 2400, distanceMeters: 6600 }, {}],
    ['is shorter, without distances', { durationSec: 2400, distanceMeters: null }, {}],
    ['comes after one with exercises', {}, { exercises: [{ id: 'e' }] }]
  ])('keeps the first one if the copy %s', (_name, ofCopy, ofFirst) => {
    const first = copy('first', 'garmin', { ...none }, { ...summary, ...ofFirst })
    expect(best(first, copy('copy', 'strava', full, ofCopy))).toEqual(['first'])
  })

  it('does not prefer a record that ran on for days', () => {
    const long = { durationSec: 100 * 3600, distanceMeters: 20000 }
    const first = copy('first', 'garmin', { ...none }, { ...summary, durationSec: 60 * 3600 })
    expect(best(first, copy('copy', 'strava', full, long))).not.toContain('copy')
  })

  it.each([
    ['the one with the track', { ...full, heartRate: 3500, time: 3500 }, 'b'],
    ['the fuller one', { ...full, heartRate: 100, time: 100 }, 'a']
  ])('moves the fullest recording to a workout without one: %s', async (_name, sizeOfB, donor) => {
    const { tx } = installTransactionDouble({ liveWorkoutIds: ['best', 'a', 'b'] })
    tx.workoutStreamV2.findFirst.mockImplementation((async ({ where }: any) => ({
      id: `stream-${where.workoutId}`
    })) as any)
    await deduplicationService.mergeDuplicateGroup({
      workouts: [
        copy('best', 'garmin', none, { plannedWorkoutId: 'plan' }),
        copy('a', 'strava', { ...full, track: 0 }),
        copy('b', 'strava', sizeOfB)
      ],
      bestWorkoutId: 'best',
      toDelete: ['a', 'b']
    })
    expect(tx.workoutStreamV2.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: `stream-${donor}` }, data: { workoutId: 'best' } })
    )
  })

  it('leaves a merge as it is, in both directions', () => {
    const poor = copy('garmin', 'garmin', { ...none }, summary)
    const fuller = copy('strava', 'strava', full)
    const hidden = (w: any, duplicateOf: string) => ({ ...w, isDuplicate: true, duplicateOf })
    expect(best(poor, hidden(fuller, 'garmin'))).toEqual([])
    expect(best(hidden(poor, 'strava'), fuller)).toEqual([])
  })
})

it('keeps separate legacy manual entries even with an imported copy', () => {
  const ride = {
    source: 'manual',
    date: new Date('2026-01-02T12:00Z'),
    type: 'Ride',
    durationSec: 1800,
    title: 'Morning commute',
    id: 'a',
    externalId: 'manual-123'
  }
  const other = {
    ...ride,
    id: 'b',
    externalId: 'manual-456',
    title: 'Evening spin',
    durationSec: 3000
  }
  const recording = { ...ride, id: 'c', source: 'strava', externalId: '789' }
  expect(deduplicationService.findDuplicateGroups([ride, other])).toEqual([])
  expect(deduplicationService.findDuplicateGroups([ride, recording])).toHaveLength(1)
  expect(
    deduplicationService.findDuplicateGroups([ride, other, recording]).flatMap((g) => g.toDelete)
  ).toHaveLength(1)
})

it('protects two date-only logs even if one completes a plan during sync', () => {
  const log = {
    source: 'manual',
    date: new Date('2026-01-02T12:00Z'),
    type: 'Ride',
    durationSec: 1800,
    title: 'Ride'
  }
  expect(
    deduplicationService.findDuplicateGroups(
      [
        { ...log, id: 'a', plannedWorkoutId: 'p' },
        { ...log, id: 'b' }
      ],
      { automatic: true }
    )
  ).toEqual([])
})

describe('manual saves and review', () => {
  const first = {
    source: 'manual',
    id: 'a',
    title: 'Lunch ride',
    type: 'Ride',
    date: new Date('2026-01-02T12:00Z'),
    durationSec: 3600,
    distanceMeters: 20000,
    createdAt: new Date('2026-01-02T16:00Z')
  }
  const next = { ...first, id: 'b', createdAt: new Date('2026-01-02T16:02Z') }
  const match = (a: any, b: any, automatic = true) =>
    deduplicationService.findDuplicateGroups([a, b], { automatic })
  it('matches a repeated save or the same plan during sync', () => {
    expect(match(first, next)).toHaveLength(1)
    expect(
      match({ ...first, plannedWorkoutId: 'p' }, { ...next, title: 'Other', plannedWorkoutId: 'p' })
    ).toHaveLength(1)
    expect(DEDUPLICATE_WORKOUT_SELECT).toHaveProperty('createdAt', true)
  })
  it.each([
    { title: 'Evening ride' },
    { distanceMeters: 25000 },
    { durationSec: 3000 },
    { createdAt: new Date('2026-01-02T16:30Z') }
  ])('only offers a different manual log for review %o', (change) => {
    const other = { ...next, ...change }
    expect(match(first, other)).toHaveLength(0)
    expect(match(first, other, false)).toHaveLength(1)
  })
})

it.each([
  [null, 1800, 'Commute', 'short'],
  [null, 3600, 'Commute', 'long'],
  [null, 2700, 'Lunch ride', 'long'],
  ['plan-short', 3600, 'Lunch ride', 'short']
])(
  'matches a recording by plan %s then duration %i then title %s',
  (plannedWorkoutId, durationSec, title, winner) => {
    const base = { type: 'Ride', date: new Date('2026-01-02T12:00Z'), source: 'manual' }
    const short = {
      ...base,
      id: 'short',
      title: 'Commute',
      durationSec: 1800,
      plannedWorkoutId: 'plan-short'
    }
    const long = {
      ...base,
      id: 'long',
      title: 'Lunch ride',
      durationSec: 3600,
      plannedWorkoutId: 'plan-long'
    }
    const recording = { ...base, id: 'rec', source: 'strava', plannedWorkoutId, durationSec, title }
    for (const logs of [
      [short, long],
      [long, short]
    ]) {
      const groups = deduplicationService.findDuplicateGroups([...logs, recording], {
        automatic: true
      })
      expect(groups).toHaveLength(1)
      expect(groups[0]!.workouts.map((w) => w.id).sort()).toEqual([winner, 'rec'].sort())
    }
  }
)

describe('assigning date-only logs to recordings', () => {
  const ride = (
    id: string,
    title: string,
    duration: number,
    source = 'manual',
    time = '12:00'
  ) => ({
    id,
    externalId: id,
    title,
    type: 'Ride',
    durationSec: duration * 60,
    source,
    date: new Date('2026-01-02T' + time + ':00Z')
  })
  const commute = ride('a', 'Commute', 30)
  const lunch = ride('b', 'Lunch ride', 60)
  it.each([
    [
      'strava and garmin',
      ride('c', 'Commute', 46, 'strava'),
      ride('d', 'Lunch ride', 60, 'garmin', '13:00')
    ],
    [
      'two from strava',
      ride('c', 'Commute', 30, 'strava', '12:05'),
      ride('d', 'Lunch ride', 60, 'strava', '13:00')
    ]
  ])('pairs both sessions independently of input order for %s', (_, one, two) => {
    for (const rows of [
      [commute, lunch, one, two],
      [two, one, lunch, commute]
    ]) {
      const groups = deduplicationService.findDuplicateGroups(rows, { automatic: true })
      expect(groups.map((g) => g.workouts.map((w) => w.id).sort()).sort()).toEqual([
        ['a', 'c'],
        ['b', 'd']
      ])
    }
  })
  it('joins each log to its session when both sessions come from two sources', () => {
    const rows = [
      commute,
      lunch,
      ride('c', 'Commute', 30, 'strava'),
      ride('d', 'Lunch ride', 60, 'strava', '13:00'),
      ride('e', 'Commute', 30, 'garmin'),
      ride('f', 'Lunch ride', 60, 'garmin', '13:00')
    ]
    for (const input of [rows, rows.toReversed()]) {
      const groups = deduplicationService.findDuplicateGroups(input, { automatic: true })
      expect(groups.map((g) => g.workouts.map((w) => w.id).sort()).sort()).toEqual([
        ['a', 'c', 'e'],
        ['b', 'd', 'f']
      ])
    }
  })
  it('gives no two logs a copy of the same session', () => {
    const rows = [
      commute,
      ride('b', 'Commute', 33),
      ride('c', 'Commute', 32, 'strava'),
      ride('e', 'Commute', 32, 'garmin'),
      ride('d', 'Commute', 35, 'strava', '13:00')
    ]
    for (const input of [rows, rows.toReversed()]) {
      const groups = deduplicationService.findDuplicateGroups(input, { automatic: true })
      expect(groups.map((g) => g.workouts.map((w) => w.id).sort()).sort()).toEqual([
        ['a', 'd'],
        ['b', 'c', 'e']
      ])
    }
  })
  it('prefers a matching title for close durations', () => {
    const other = ride('b', 'Lunch ride', 31)
    const recording = ride('c', 'Commute', 31, 'strava')
    const groups = deduplicationService.findDuplicateGroups([recording, other, commute], {
      automatic: true
    })
    expect(groups[0]!.workouts.map((w) => w.id).sort()).toEqual(['a', 'c'])
  })
})

it('offers unmatched manual entries for explicit review and keeps the best recording match alone', () => {
  const commute = {
    id: 'a',
    title: 'Commute',
    type: 'Ride',
    date: new Date('2026-01-02T12:00Z'),
    source: 'manual',
    durationSec: 1800
  }
  const lunch = { ...commute, id: 'b', title: 'Lunch ride', durationSec: 3600 }
  const recording = { ...lunch, id: 'c', source: 'strava' }
  const review = (rows: any[]) =>
    deduplicationService.findDuplicateGroups(rows, { automatic: false })
  expect(review([commute, lunch])).toMatchObject([{ uncertain: true }])
  for (const rows of [
    [recording, commute, lunch],
    [commute, lunch, recording]
  ]) {
    const groups = review(rows)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.workouts.map((w) => w.id).sort()).toEqual(['b', 'c'])
    expect(groups[0]!.uncertain).toBeFalsy()
  }
  const repeat = { ...commute, id: 'again', plannedWorkoutId: 'p' }
  expect(review([repeat, { ...repeat, id: 'copy' }])[0]!.uncertain).toBeFalsy()
})

it.each([40, 80])('bounds comparisons across %i days of manual logs and split files', (days) => {
  const workouts = Array.from({ length: days }, (_, day) => {
    const ride = {
      date: new Date(Date.UTC(2026, 0, day + 1, 12)),
      type: 'Ride',
      title: 'Ride',
      durationSec: 3600
    }
    return [
      { ...ride, source: 'manual', id: 'a' + day, plannedWorkoutId: 'p' + day },
      { ...ride, source: 'manual', id: 'b' + day, plannedWorkoutId: 'q' + day },
      { ...ride, source: day % 2 ? 'strava' : 'polar', id: 'c' + day },
      {
        ...ride,
        source: 'fit_file',
        id: 'd' + day,
        externalId: day + '_session_1',
        date: new Date(Date.UTC(2026, 0, day + 1, 5))
      }
    ]
  }).flat()
  const compare = vi.spyOn(deduplicationService, 'areDuplicates')
  try {
    expect(deduplicationService.findDuplicateGroups(workouts)).toHaveLength(days)
    expect(compare.mock.calls.length).toBeLessThan(20 * days)
  } finally {
    compare.mockRestore()
  }
})

it.each([40, 80])('checks nearby whole recordings for %i multisport activities', (days) => {
  const workouts = Array.from({ length: days }, (_, day) => {
    const start = Date.UTC(2026, 0, day + 1, 12)
    return [
      {
        id: 'whole' + day,
        source: 'strava',
        type: 'Triathlon',
        date: new Date(start + 3 * 3600000 + 120000),
        durationSec: 7200
      },
      ...[0, 1].map((leg) => ({
        id: day + '-' + leg,
        source: 'fit_file',
        externalId: day + '_session_' + leg,
        type: leg ? 'Ride' : 'Swim',
        date: new Date(start + leg * 3600000),
        durationSec: 3600
      }))
    ]
  }).flat()
  const covers = vi.spyOn(deduplicationService, 'coversAllLegs')
  try {
    const { wholeCopyIds } = deduplicationService.findWholeCopies(workouts, new Map())
    expect(wholeCopyIds.size).toBe(days)
    expect(covers.mock.calls.length).toBeLessThanOrEqual(2 * days)
  } finally {
    covers.mockRestore()
  }
})

it.each([40, 80])('visits Garmin leg assignments once for %i incomplete activities', (days) => {
  const workouts = Array.from({ length: days }, (_, day) => {
    const start = Date.UTC(2026, 0, day + 1, 12)
    return [0, 1, 2].map((part) => ({
      id: day + '-' + part,
      source: 'garmin',
      externalId: part ? day + '-' + part : String(day),
      rawJson: part ? { parentSummaryId: String(day) } : null,
      date: new Date(start + part * 3600000),
      durationSec: part ? 3600 : 14400
    }))
  }).flat()
  const assignments = deduplicationService.assignFitLegs(workouts)
  const lookup = vi.spyOn(assignments, 'get')
  const groups = deduplicationService.findIncompleteGarminActivities(
    workouts,
    assignments,
    () => false
  )
  expect(groups.size).toBe(days)
  expect(lookup.mock.calls.length).toBeLessThanOrEqual(workouts.length)
})
