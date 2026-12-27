import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { parseFitFile } from '../../server/utils/fit'
import { runIngestFitFile } from '../../trigger/ingest-fit-file'

vi.mock('../../server/utils/fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/utils/fit')>()),
  parseFitFile: vi.fn()
}))
vi.mock('../../server/utils/trigger-workout-deduplication', () => ({
  triggerWorkoutDeduplicationIfEnabled: vi.fn()
}))
vi.mock('../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(async () => ({ ctl: 0, atl: 0 }))
}))
// The real one needs Redis.
const locks = vi.hoisted(() => new Map<string, Promise<void>>())
vi.mock('../../server/utils/shared-lock', () => ({
  waitForSharedLock: vi.fn(async (key: string) => {
    const before = locks.get(key) ?? Promise.resolve()
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    locks.set(
      key,
      before.then(() => held)
    )
    await before
    return async () => release()
  })
}))

const userId = 'repeated-fit-user'
const start = Date.parse('2026-06-01T06:00:00.000Z')
const session = (values: object = {}, minute = 0) => ({
  start_time: new Date(start + minute * 60_000),
  sport: 'running',
  total_timer_time: 1800,
  total_distance: 5012.34,
  total_calories: 310,
  ...values
})

let files = 0
const records = (samples: number, values: object = {}) =>
  Array.from({ length: samples }, (_, i) => ({
    timestamp: new Date(start + i * 1000),
    elapsed_time: i,
    heart_rate: 140,
    power: 200,
    cadence: 85,
    distance: i * 3,
    speed: 3,
    altitude: 100 + i,
    position_lat: 47.5,
    position_long: 19,
    ...values
  }))

async function upload(
  sessions: object[],
  payload: object = {},
  samples: object[] = [],
  filename?: string
) {
  vi.mocked(parseFitFile).mockResolvedValue({
    protocolVersion: 32,
    profileVersion: 2100,
    sessions,
    laps: [],
    records: samples,
    events: [],
    device_infos: []
  } as any)
  const name = `upload-${++files}`
  const file = await prisma.fitFile.create({
    data: { userId, filename: filename ?? `${name}.fit`, fileData: Buffer.from(name), hash: name }
  })
  return runIngestFitFile({ userId, fitFileId: file.id, ...payload })
}
const stored = () => prisma.workout.findMany({ where: { userId }, orderBy: { date: 'asc' } })

beforeEach(async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })
})
afterEach(async () => {
  await prisma.fitFile.deleteMany({ where: { userId } })
  await prisma.workout.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
})

describe('a recording that arrives again under another name', () => {
  it('keeps the stored workout and drops the file', async () => {
    const first = await upload([session()])
    await expect(upload([session()])).resolves.toMatchObject({
      success: true,
      workoutId: (first as any).workoutId
    })

    expect(await stored()).toHaveLength(1)
    expect(await prisma.fitFile.count({ where: { userId } })).toBe(1)
  })

  it('is recognized with its samples', async () => {
    const full = { avg_heart_rate: 140, avg_power: 200, max_power: 420, total_ascent: 60 }
    await upload([session(full)], {}, records(60))
    await upload([session(full)], {}, records(60))
    expect(await stored()).toHaveLength(1)
  })

  it('is recognized in another encoding, with rounded samples', async () => {
    const full = { avg_heart_rate: 140 }
    await upload([session(full)], {}, records(60, { altitude: 100.4, speed: 3.04 }))
    const rounded = records(60, { altitude: 100, speed: undefined, enhanced_speed: 3 })
    await upload([session(full)], {}, rounded)
    expect(await stored()).toHaveLength(1)
  })

  it('is recognized when we worked out what the file does not state', async () => {
    const minute = session({ total_timer_time: 60 })
    const { workoutId } = (await upload([minute], {}, records(60))) as any
    await upload([minute], {}, records(60))
    expect(await stored()).toMatchObject([{ id: workoutId, averageHr: 140, averageWatts: 200 }])
    // An import from before that has none of them
    await prisma.workout.update({
      where: { id: workoutId },
      data: { averageHr: null, averageWatts: null, normalizedPower: null, maxWatts: null }
    })
    await upload([minute], {}, records(60))
    expect(await stored()).toHaveLength(1)
  })

  it('is recognized when both arrive at once', async () => {
    await Promise.all([upload([session()]), upload([session()])])
    expect(await stored()).toHaveLength(1)
  })

  it('is recognized after the athlete corrected it and a merge filled a gap', async () => {
    const { workoutId } = (await upload([session()])) as any
    await prisma.workout.update({
      where: { id: workoutId },
      data: { distanceMeters: 6000, manuallyEditedFields: ['distanceMeters'], averageHr: 140 }
    })
    await upload([session()])
    expect(await stored()).toHaveLength(1)
  })

  it('is recognized with all its sessions', async () => {
    const run = session({ sport: 'cycling' }, 40)
    await upload([session(), run])
    await upload([session(), run])
    expect(await stored()).toHaveLength(2)
  })
})

describe('another recording with the same start', () => {
  it.each([
    ['another duration', { total_timer_time: 1900 }],
    ['heart rate that the stored one lacks', { avg_heart_rate: 140 }],
    ['an ascent that the stored one lacks', { total_ascent: 640 }],
    ['a load that the stored one lacks', { training_stress_score: 80 }]
  ])('is stored when it has %s', async (_name, values) => {
    await upload([session()])
    await upload([session(values)])
    expect(await stored()).toHaveLength(2)
  })

  it('is stored when it has a load and the stored one only our estimate', async () => {
    const { workoutId } = (await upload([session()])) as any
    await prisma.workout.update({ where: { id: workoutId }, data: { tss: 18, tssEstimate: 18 } })
    await upload([session({ training_stress_score: 80 })])
    expect(await stored()).toHaveLength(2)
  })

  it.each([
    ['samples that the stored one lacks', [], records(60)],
    ['a channel that it lacks', records(60, { power: undefined }), records(60)],
    ['more samples', records(30), records(60)]
  ])('is stored when it has %s', async (_name, before, after) => {
    await upload([session()], {}, before)
    await upload([session()], {}, after)
    expect(await stored()).toHaveLength(2)
  })

  it('is stored when its samples differ, also with the same averages', async () => {
    const swapped = (first: number, second: number) =>
      records(60).map((record, i) => ({ ...record, power: i < 30 ? first : second }))
    const summary = session({ avg_power: 200, max_power: 300 })
    await upload([summary], {}, swapped(100, 300))
    await upload([summary], {}, swapped(300, 100))
    expect(await stored()).toHaveLength(2)
  })

  it('is stored when only one of its sessions is known', async () => {
    await upload([session()])
    await upload([session(), session({}, 40)])
    expect(await stored()).toHaveLength(3)
  })

  it('is stored when the first import never finished', async () => {
    const { workoutId } = (await upload([session()])) as any
    await prisma.fitFile.deleteMany({ where: { workoutId } })
    await upload([session()])
    expect(await stored()).toHaveLength(2)
  })

  it.each(['same.fit', undefined])(
    'is stored when it only states another elapsed time, as %s',
    async (filename) => {
      const summary = { total_distance: undefined, total_calories: undefined }
      await upload([session(summary)], {}, [], filename)
      const ride = { ...summary, sport: 'cycling', total_timer_time: undefined }
      await upload([session({ ...ride, total_elapsed_time: 3600 })], {}, [], filename)
      expect((await stored()).map((workout) => workout.durationSec).sort()).toEqual([1800, 3600])
      expect(await prisma.fitFile.count({ where: { userId } })).toBe(2)
    }
  )

  it('is stored when the sender names it itself', async () => {
    await upload([session()])
    await upload([session()], { externalId: 'health_1' })
    expect(await stored()).toHaveLength(2)
  })
})
