import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { deduplicationService } from '../../server/utils/services/deduplicationService'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'

const userId = 'record-locks-user'
const date = new Date('2026-11-20T08:00:00Z')

const addWorkout = (id: string) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source: id,
      externalId: id,
      type: 'Ride',
      title: id,
      date,
      durationSec: 3600,
      elevationGain: 10
    }
  })
const record = (workoutId: string, value: number, type = 'POWER_5S') => ({
  data: { userId, workoutId, value, date, type, category: 'CYCLE' as const, unit: 'W' }
})
const holders = async () =>
  (await prisma.personalBest.findMany({ where: { userId } })).map((best) => best.workoutId)

const untilBlocked = () =>
  vi.waitFor(
    async () => {
      const waiting = await prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(waiting).toHaveLength(1)
    },
    { timeout: 4000 }
  )

describe('records of a workout that goes away while they are detected (CW-1445)', () => {
  const clear = () => prisma.user.deleteMany({ where: { id: userId } })
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'record-locks@example.test' } })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('deletes the workout without a deadlock and stores no record for it', async () => {
    await addWorkout('ride')
    await prisma.personalBest.create(record('ride', 300))
    let detection: Promise<boolean> | undefined

    await prisma.$transaction(async (tx) => {
      await pbDetectionService.removeForWorkout(userId, 'ride', tx)
      detection = pbDetectionService.processCandidate(userId, 'ride', date, {
        type: 'POWER_5S',
        category: 'CYCLE',
        value: 900,
        unit: 'W',
        label: '5s'
      } as any)
      detection.catch(() => {})
      await untilBlocked()
      await tx.workout.delete({ where: { id: 'ride' } })
    })

    expect(await detection).toBe(false)
    expect(await holders()).toEqual([])
  })

  it('moves a record that a detection stores just before the copy is hidden', async () => {
    await addWorkout('best')
    await addWorkout('copy')
    const workouts = await prisma.workout.findMany({ where: { userId } })
    let merge: Promise<unknown> | undefined

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = 'copy' FOR SHARE`
      merge = deduplicationService.mergeDuplicateGroup({
        workouts,
        bestWorkoutId: 'best',
        toDelete: ['copy']
      } as any)
      merge.catch(() => {})
      await untilBlocked()
      await tx.personalBest.create(record('copy', 900, 'ELEVATION_GAIN'))
    })
    await merge

    expect(await holders()).toEqual(['best'])
  })
})
