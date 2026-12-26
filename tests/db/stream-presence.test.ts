import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'

const userId = 'stream-presence-user'
const zones = [{ min: 0, max: 100 }]

/** One workout per case: its rows in both stream tables, and whether it has usable streams. */
const cases: Record<
  string,
  {
    v2?: Partial<Prisma.WorkoutStreamV2UncheckedCreateInput>
    v1?: Partial<Prisma.WorkoutStreamUncheckedCreateInput>
    usable: boolean
  }
> = {
  'no-rows': { usable: false },
  'v2-time': { v2: { time: [0, 1] }, usable: true },
  'v2-heartrate': { v2: { heartrate: [120] }, usable: true },
  'v2-watts': { v2: { watts: [200] }, usable: true },
  'v2-velocity': { v2: { velocity: [3.5] }, usable: true },
  'v2-gps': { v2: { lat: [47.5], lng: [19.1] }, usable: true },
  'v2-hr-zones': { v2: { hrZoneTimes: zones }, usable: true },
  'v2-power-zones': { v2: { powerZoneTimes: zones }, usable: true },
  'v2-empty': { v2: { time: [] }, usable: false },
  'v2-json-null': { v2: { hrZoneTimes: Prisma.JsonNull }, usable: false },
  'v2-only-cadence': { v2: { cadence: [90] }, usable: false },
  'v1-time': { v1: { time: [0, 1] }, usable: true },
  'v1-gps': { v1: { latlng: [[47.5, 19.1]] }, usable: true },
  'v1-hr-zones': { v1: { hrZoneTimes: zones }, usable: true },
  'v1-empty': { v1: { time: [], watts: Prisma.JsonNull }, usable: false },
  'v2-one-second': { v2: { time: [0] }, usable: true },
  'v2-long': { v2: { watts: Array.from({ length: 7200 }, () => 200) }, usable: true },
  'v1-behind-empty-v2': { v2: { time: [] }, v1: { heartrate: [120] }, usable: true }
}
const ids = Object.keys(cases)
const usableIds = ids.filter((id) => cases[id]!.usable).sort()

describe('stream presence queries (CW-547)', () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: userId, email: 'stream-presence@example.com' } })
    for (const [id, { v2, v1 }] of Object.entries(cases)) {
      await prisma.workout.create({
        data: {
          id,
          userId,
          externalId: id,
          source: 'test',
          date: new Date('2026-01-01T00:00:00Z'),
          title: id,
          durationSec: 60
        }
      })
      if (v2) await prisma.workoutStreamV2.create({ data: { workoutId: id, ...v2 } })
      if (v1) await prisma.workoutStream.create({ data: { workoutId: id, ...v1 } })
    }
  })

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })

  it('finds the same workouts as reading the streams does', async () => {
    const logged = vi.spyOn(console, 'error')

    const present = await workoutStreamRepository.findManyByWorkoutIds(ids, { fields: [] })
    const read = await workoutStreamRepository.findManyByWorkoutIds(ids)

    expect([...present.keys()].sort()).toEqual(usableIds)
    expect([...read.keys()].sort()).toEqual(usableIds)
    // A failed query is logged and otherwise looks like missing streams.
    expect(logged).not.toHaveBeenCalled()
  })
})
