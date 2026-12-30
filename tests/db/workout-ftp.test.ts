import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { calculateWorkoutStress } from '../../server/utils/calculate-workout-stress'
import { normalizeTSS } from '../../server/utils/normalize-tss'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const userId = 'workout-ftp-user'
const samples = (value: number) => Array.from({ length: 3600 }, () => value)

/** An hour at 300 W and 130 bpm. */
const addWorkout = async (type: string | null, values: object = {}) => {
  const { id } = await prisma.workout.create({
    data: {
      userId,
      externalId: `${type}`,
      source: 'garmin',
      date: new Date(Date.UTC(2026, 5, 10, 8)),
      title: 'Activity',
      type,
      durationSec: 3600,
      ...values
    }
  })
  await prisma.workoutStreamV2.create({
    data: {
      workoutId: id,
      time: Array.from({ length: 3600 }, (_, second) => second),
      watts: samples(300),
      heartrate: samples(130)
    }
  })
  return id
}
const addRunProfile = (ftp: number | null) =>
  prisma.sportSettings.create({
    data: { userId, name: 'Run', types: ['Run'], source: 'system', externalId: 'run', ftp }
  })

beforeEach(async () => {
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.com`, ftp: 200, maxHr: 190, restingHr: 50 }
  })
})
afterEach(async () => {
  await prisma.workout.deleteMany({ where: { userId } })
  await prisma.sportSettings.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
})

// Heart rate gives 43 and the general FTP of 200 W gives 225
describe('load from power (CW-1396)', () => {
  it.each(['Ride', 'VirtualRide', 'Workout', null])(
    'measures %s against the general FTP',
    async (type) => {
      const result = await normalizeTSS(await addWorkout(type), userId)
      expect(result).toMatchObject({ tss: 225, source: 'calculated_power' })
    }
  )

  it.each(['Run', 'TrailRun', 'Walk', 'Hike', 'NordicSki', 'Rowing'])(
    'goes by heart rate for %s without a threshold of its own',
    async (type) => {
      const id = await addWorkout(type)
      expect((await normalizeTSS(id, userId)).source).toBe('calculated_hr')
    }
  )

  it.each([
    ['its own threshold', 300, 100],
    ['no threshold', null, 43],
    ['the general FTP that a new profile started with', 200, 43],
    ['a general FTP from before', 180, 43]
  ])('measures a run by a profile with %s', async (_name, ftp, tss) => {
    await addRunProfile(ftp)
    expect((await normalizeTSS(await addWorkout('Run'), userId)).tss).toBe(tss)
  })

  it.each([
    ['a threshold below the general one that was entered', {}, 277.8],
    ['the general FTP from before a change', { oldValue: 180 }, 43],
    [
      'a general FTP that is only known since later',
      { date: new Date('2100-01-01'), oldValue: 190 },
      43
    ],
    [
      'a threshold entered before there was a general one (CW-1633)',
      { date: new Date('2100-01-01') },
      277.8
    ]
  ])('measures a run by %s', async (_name, change, tss) => {
    await prisma.metricHistory.create({
      data: {
        userId,
        type: 'FTP',
        value: 200,
        source: 'MANUAL',
        date: new Date('2026-01-01'),
        ...change
      }
    })
    await addRunProfile(180)
    const run = await addWorkout('Run')
    expect((await normalizeTSS(run, userId)).tss).toBe(tss)
    // A ride that was measured with it shows that it was the general one
    await addWorkout('Ride', { ftp: 180 })
    await prisma.workout.update({ where: { id: run }, data: { tss: null } })
    expect((await normalizeTSS(run, userId)).tss).toBe(43)
  })

  it('trusts any threshold of a profile from Intervals.icu', async () => {
    const profile = await addRunProfile(200)
    await prisma.sportSettings.update({ where: { id: profile.id }, data: { source: 'intervals' } })
    expect((await normalizeTSS(await addWorkout('Run'), userId)).tss).toBe(225)
  })

  it('takes the FTP of a ride or of an activity without a type for later rides', async () => {
    const date = new Date(Date.UTC(2026, 5, 9, 8))
    await addWorkout(null, { ftp: 300, date })
    expect((await normalizeTSS(await addWorkout('Ride'), userId)).tss).toBe(100)
  })

  it('measures a past triathlon by the FTP of the rides around it', async () => {
    const date = new Date(Date.UTC(2026, 5, 9, 8))
    await addWorkout('Ride', { ftp: 300, date })
    expect((await normalizeTSS(await addWorkout('Triathlon'), userId)).tss).toBe(100)
    expect((await normalizeTSS(await addWorkout('Swimrun'), userId)).source).toBe('calculated_hr')
  })

  it('takes the FTP of a run only from Intervals.icu', async () => {
    const synced = await addWorkout('Run', { source: 'intervals', ftp: 300 })
    expect((await normalizeTSS(synced, userId)).tss).toBe(100)
    const other = await addWorkout('TrailRun', { ftp: 200 })
    expect((await normalizeTSS(other, userId)).source).toBe('calculated_hr')
  })

  it('does not take the FTP of an earlier run for a ride', async () => {
    const date = new Date(Date.UTC(2026, 5, 9, 8))
    await addWorkout('Run', { source: 'intervals', ftp: 300, date })
    expect((await normalizeTSS(await addWorkout('Ride'), userId)).tss).toBe(225)
  })

  it('works out the same when a new activity arrives', async () => {
    const run = await addWorkout('Run')
    await calculateWorkoutStress(run, userId)
    const ride = await addWorkout('Ride')
    await calculateWorkoutStress(ride, userId)
    const load = (id: string) =>
      prisma.workout.findUnique({ where: { id }, select: { tss: true, ftp: true } })
    expect(await load(run)).toEqual({ tss: 43, ftp: null })
    expect(await load(ride)).toEqual({ tss: 225, ftp: 200 })
  })
})
