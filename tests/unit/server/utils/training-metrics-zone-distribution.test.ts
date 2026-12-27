import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  calculateZoneDistribution,
  resolveWorkoutZones
} from '../../../../server/utils/training-metrics'
import { prisma } from '../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    workoutStream: {
      findMany: vi.fn()
    },
    workoutStreamV2: {
      findMany: vi.fn()
    },
    workout: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getDefault: vi.fn(),
    getForActivityType: vi.fn()
  }
}))

describe('calculateZoneDistribution sport profile selection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([])
  })

  it('uses the matching sport profile when all workouts are the same sport', async () => {
    const zones = [
      { name: 'Run Z1', min: 0, max: 100 },
      { name: 'Run Z2', min: 101, max: 200 }
    ]

    vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w1', type: 'Run' }] as any)
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
      {
        workoutId: 'w1',
        heartrate: [90, 150],
        watts: [90, 150],
        hrZoneTimes: null,
        powerZoneTimes: null
      }
    ] as any)
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      hrZones: [{ name: 'Default', min: 0, max: 999 }],
      powerZones: [{ name: 'Default', min: 0, max: 999 }]
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: zones,
      powerZones: zones
    } as any)

    const result = await calculateZoneDistribution(['w1'], 'user-1')

    expect(sportSettingsRepository.getForActivityType).toHaveBeenCalledWith('user-1', 'Run')
    expect(result.hr?.zones[0]?.name).toBe('Run Z1')
    expect(result.hr?.zones[1]?.name).toBe('Run Z2')
    expect(result.power?.zones[0]?.name).toBe('Run Z1')
    expect(result.power?.zones[1]?.name).toBe('Run Z2')
  })

  it('falls back to the default profile for a sport without a profile of its own', async () => {
    const defaultZones = [
      { name: 'Default Z1', min: 0, max: 100 },
      { name: 'Default Z2', min: 101, max: 200 }
    ]

    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { id: 'w1', type: 'Run' },
      { id: 'w2', type: 'Ride' }
    ] as any)
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
      {
        workoutId: 'w1',
        heartrate: [90, 150],
        watts: [90, 150],
        hrZoneTimes: null,
        powerZoneTimes: null
      }
    ] as any)
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
      hrZones: defaultZones,
      powerZones: defaultZones
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(undefined as any)

    const result = await calculateZoneDistribution(['w1', 'w2'], 'user-1')

    expect(result.hr?.zones[0]?.name).toBe('Default Z1')
    expect(result.power?.zones[0]?.name).toBe('Default Z1')
  })
})

describe('calculateZoneDistribution stream storage versions (CW-878)', () => {
  const zones = [
    { name: 'Z1', min: 0, max: 100 },
    { name: 'Z2', min: 101, max: 200 }
  ]
  const samples = { time: [0, 1, 2, 3], heartrate: [90, 90, 90, 150], watts: [90, 150, 150, 150] }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([])
    vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w1', type: 'Run' }] as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: zones,
      powerZones: zones
    } as any)
  })

  const percentages = async (ids: string[]) => {
    const result = await calculateZoneDistribution(ids, 'user-1')
    return {
      hr: result.hr?.zones.map((z) => z.percentage),
      power: result.power?.zones.map((z) => z.percentage)
    }
  }

  it('leaves out the time in which the power meter was off', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      {
        workoutId: 'w1',
        ...samples,
        watts: [150, 150, 0, 0],
        extrasMeta: { powerReadings: { gaps: [[2, 3]] } }
      }
    ])
    expect((await percentages(['w1'])).power).toEqual([0, 100])
    expect((prisma as any).workoutStreamV2.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ extrasMeta: true }) })
    )
  })

  it('reads a workout stored only in V2', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      { workoutId: 'w1', ...samples }
    ])

    expect(await percentages(['w1'])).toEqual({ hr: [75, 25], power: [25, 75] })
  })

  it('reads a workout stored only in V1', async () => {
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
      { workoutId: 'w1', ...samples }
    ] as any)

    expect(await percentages(['w1'])).toEqual({ hr: [75, 25], power: [25, 75] })
  })

  it('combines V1 and V2 workouts in one selection', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      { workoutId: 'w1', hrZoneTimes: [30, 10, 0, 0, 0] }
    ])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
      { workoutId: 'w2', hrZoneTimes: [0, 40, 0, 0, 0] }
    ] as any)

    expect((await percentages(['w1', 'w2'])).hr).toEqual([37.5, 62.5])
  })

  it('keeps stored times for a custom profile with fewer than five zones', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      { workoutId: 'w1', hrZoneTimes: [30, 10], powerZoneTimes: [10, 30] }
    ])
    expect(await percentages(['w1'])).toEqual({ hr: [75, 25], power: [25, 75] })
  })
  it('uses the stored zone times of a workout without readings', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      {
        workoutId: 'w1',
        hrZoneTimes: [30, 10, 0, 0, 0],
        powerZoneTimes: [10, 30, 0, 0, 0]
      }
    ])

    expect(await percentages(['w1'])).toEqual({ hr: [75, 25], power: [25, 75] })
  })

  it('counts the readings against the current zones, not the stored zone times', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      { workoutId: 'w1', ...samples, hrZoneTimes: [40, 0, 0, 0, 0], powerZoneTimes: null }
    ])

    expect((await percentages(['w1'])).hr).toEqual([75, 25])
  })

  it('uses the zones of the thresholds when the athlete has saved none', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: [],
      powerZones: [],
      ftp: 150
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ hrZones: [], lthr: 170 } as any)
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      { workoutId: 'w1', time: [0, 1], heartrate: [130, 130], watts: [150, 150] }
    ])

    const result = await calculateZoneDistribution(['w1'], 'user-1')

    const zoneOf = (zones: any[] = []) => zones.find((zone) => zone.percentage === 100)?.name
    expect(zoneOf(result.power?.zones)).toBe('Z4 Threshold')
    expect(zoneOf(result.hr?.zones)).toBe('Z1 Recovery')
  })

  it('never selects lat, lng, or velocity when falling back to raw series', async () => {
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([
      { workoutId: 'w1', ...samples }
    ])

    await percentages(['w1'])

    for (const [args] of vi.mocked((prisma as any).workoutStreamV2.findMany).mock.calls) {
      expect(args.select).not.toHaveProperty('lat')
      expect(args.select).not.toHaveProperty('lng')
      expect(args.select).not.toHaveProperty('velocity')
    }
  })
})

describe('calculateZoneDistribution stored zone times', () => {
  it('keeps the seconds of zones that the athlete no longer has', async () => {
    vi.clearAllMocks()
    const zones = [1, 2, 3, 4, 5].map((n) => ({ name: `Now ${n}`, min: n, max: n + 1 }))
    vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w1', type: 'Ride' }] as any)
    vi.mocked((prisma as any).workoutStreamV2.findMany).mockResolvedValue([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
      {
        workoutId: 'w1',
        heartrate: null,
        watts: null,
        hrZoneTimes: null,
        powerZoneTimes: [0, 0, 0, 0, 0, 300, 300]
      }
    ] as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      powerZones: zones
    } as any)

    const result = await calculateZoneDistribution(['w1'], 'user-1')

    expect(result.power?.totalTime).toBe(600)
    expect(result.power?.zones.map((zone) => zone.name)).toContain('Z7')
  })
})

it('uses indoor boundaries for a workout with family zones and an indoor threshold', () => {
  const profile = { ftp: 260, indoorFtp: 240, powerZones: [{ name: 'Z2', min: 130, max: 195 }] }
  expect(resolveWorkoutZones(profile, {}, null, 'VirtualRide').power).toEqual([
    { name: 'Z2', min: 120, max: 180 }
  ])
})
