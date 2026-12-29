import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { linkWorkoutToMatchingPlannedWorkout } from '../../server/utils/planned-workout-linking'
import { lockUser } from '../../server/utils/user-lock'
import { userRepository } from '../../server/utils/repositories/userRepository'

const userId = 'second-copy-user'

const importWorkout = async (id: string, extra: object = {}) => {
  const workout = await prisma.workout.create({
    data: {
      id,
      userId,
      source: 'fit_file',
      externalId: id,
      type: 'Ride',
      title: 'Ride',
      date: new Date('2026-11-20T08:00:00Z'),
      durationSec: 3600,
      ...extra
    }
  })
  await linkWorkoutToMatchingPlannedWorkout(workout)
  const { plannedWorkoutId } = await prisma.workout.findUniqueOrThrow({ where: { id } })
  return plannedWorkoutId
}

describe('imports of one activity from two sources (CW-1392)', () => {
  const clear = () => prisma.user.deleteMany({ where: { id: userId } })
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'second-copy@example.test', ftp: 250 } })
    for (const [id, durationSec] of [
      ['long', 3600],
      ['short', 1800]
    ] as const) {
      await prisma.plannedWorkout.create({
        data: {
          id,
          userId,
          externalId: id,
          date: new Date('2026-11-20T00:00:00Z'),
          title: id,
          type: 'Ride',
          durationSec
        }
      })
    }
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('complete one plan, and leave the other to the second ride of the day', async () => {
    expect(await importWorkout('file')).toBe('long')
    const copy = { source: 'strava', date: new Date('2026-11-20T08:00:20Z'), durationSec: 3580 }
    expect(await importWorkout('strava', copy)).toBeNull()
    const later = { date: new Date('2026-11-20T17:00:00Z'), durationSec: 1800 }
    expect(await importWorkout('evening', later)).toBe('short')
  })

  it('complete none after the athlete unlinked one of them', async () => {
    await importWorkout('file', { autoLinkDisabledAt: new Date() })
    expect(await importWorkout('strava', { source: 'strava' })).toBeNull()
  })

  it('finds the FTP of an old ride in the database', async () => {
    await importWorkout('run', { type: 'Run', ftp: 320, date: new Date('2025-03-02T08:00:00Z') })
    await importWorkout('ride', { ftp: 230, date: new Date('2025-03-01T08:00:00Z') })
    const date = new Date('2025-04-01T08:00:00Z')
    expect(await userRepository.findFtpForDate(userId, date, 'VirtualRide')).toBe(230)
    expect(await userRepository.findFtpForDate(userId, date, null)).toBe(230)

    // The run was calculated with the FTP of another sport once
    await prisma.sportSettings.create({
      data: { userId, name: 'Run', types: ['Run'], ftp: 340, source: 'manual', externalId: 'run' }
    })
    expect(await userRepository.findFtpForDate(userId, date, 'TrailRun')).toBe(340)
  })

  it('compares the start of a race abroad with the clock of its venue', async () => {
    await prisma.user.update({ where: { id: userId }, data: { timezone: 'Europe/Berlin' } })
    await prisma.plannedWorkout.create({
      data: {
        id: 'london',
        userId,
        externalId: 'london',
        date: new Date('2026-11-22T00:00:00Z'),
        startTime: '08:00',
        title: 'London 10K',
        type: 'Run',
        category: 'RACE_A',
        durationSec: 3000
      }
    })
    const run = (time: string, minutes: number) => ({
      type: 'Run',
      date: new Date(`2026-11-22T${time}:00Z`),
      durationSec: minutes * 60,
      rawJson: { start_date_local: `2026-11-22T${time}:00Z` }
    })
    expect(await importWorkout('warm-up', run('07:00', 10))).toBeNull()
    // Given up after a few minutes
    expect(await importWorkout('start', run('08:02', 12))).toBe('london')
  })

  it('completes a planned triathlon once, with its three recorded legs', async () => {
    await prisma.plannedWorkout.create({
      data: {
        id: 'race',
        userId,
        externalId: 'race',
        date: new Date('2026-11-22T00:00:00Z'),
        title: 'City race',
        type: 'Triathlon',
        tss: 180
      }
    })
    const leg = (type: string, time: string, minutes: number) => ({
      type,
      date: new Date(`2026-11-22T${time}:00Z`),
      durationSec: minutes * 60
    })
    expect(await importWorkout('leg-3', leg('Running', '10:07', 50))).toBeNull()
    expect(await importWorkout('leg-2', leg('Cycling', '08:34', 90))).toBeNull()
    expect(await importWorkout('leg-1', leg('Swimming', '08:00', 30))).toBe('race')
    const linked = await prisma.workout.count({ where: { userId, plannedWorkoutId: 'race' } })
    expect(linked).toBe(3)
    const race = await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: 'race' } })
    expect(race).toMatchObject({ completed: true, completionStatus: 'COMPLETED' })
  })

  it('leaves the plan open when a leg is edited while the legs are matched (CW-1501)', async () => {
    await prisma.plannedWorkout.create({
      data: {
        id: 'brick',
        userId,
        externalId: 'brick',
        date: new Date('2026-11-22T00:00:00Z'),
        title: 'Brick',
        type: 'Brick'
      }
    })
    const leg = (type: string, time: string) => ({
      type,
      date: new Date(`2026-11-22T${time}:00Z`),
      durationSec: 1800
    })
    await importWorkout('leg-1', leg('Ride', '08:00'))
    let imported!: Promise<string | null>
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      imported = importWorkout('leg-2', leg('Run', '08:32'))
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ blocked: number }[]>`
          SELECT count(*)::int AS blocked FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
        expect(row!.blocked).toBe(1)
      })
      await tx.workout.update({ where: { id: 'leg-1' }, data: { type: 'Yoga' } })
    })
    expect(await imported).toBeNull()
  })

  it.each([
    ['Duathlon', ['Walking', 'Rowing'], ['Running', 'Cycling']],
    ['Aquathlon', ['Cycling', 'Running'], ['Swimming', 'Running']],
    ['Brick', ['Walking', 'Cycling'], ['Cycling', 'Running']]
  ])('completes a %s only with the legs of its sports', async (type, others, own) => {
    const planOn = async (id: string, date: string, types: string[]) => {
      await prisma.plannedWorkout.create({
        data: { id, userId, externalId: id, date: new Date(date), title: id, type }
      })
      let planId = null
      for (const [i, sport] of types.entries()) {
        planId = await importWorkout(`${id}-${i}`, {
          type: sport,
          date: new Date(new Date(date).getTime() + (8 + i) * 3_600_000),
          durationSec: 3000
        })
      }
      return planId
    }
    expect(await planOn('wrong', '2026-11-24T00:00:00Z', others)).toBeNull()
    expect(await planOn('right', '2026-11-26T00:00:00Z', own)).toBe('right')
  })
})
