import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { queueWorkoutInsightEmail } from '../../server/utils/workout-insight-email'

const h = vi.hoisted(() => ({ queueEmail: vi.fn() }))
vi.mock('../../server/utils/email-service', () => ({ queueEmail: h.queueEmail }))

const userId = crypto.randomUUID()
const DAY = 24 * 60 * 60 * 1000
const start = new Date(Date.now() - 2 * 60 * 60 * 1000)
const daysFromNow = (days: number) => new Date(start.getTime() + days * DAY)
const calendarDay = (days: number) => new Date(daysFromNow(days).toISOString().slice(0, 10))

const ride = (daysAgo: number, overrides: object = {}) => ({
  userId,
  externalId: crypto.randomUUID(),
  source: 'manual',
  type: 'Ride',
  title: 'Ride',
  date: daysFromNow(-daysAgo),
  durationSec: 3600,
  distanceMeters: 30000,
  averageWatts: 180,
  averageHr: 140,
  tss: 60,
  ...overrides
})

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.test`,
      name: 'Mara',
      timezone: 'UTC',
      ftp: 260,
      lthr: 168,
      aiAutoAnalyzeWorkouts: false,
      personalBestsBackfilledAt: new Date()
    }
  })
  await prisma.workout.createMany({
    data: [2, 5, 8, 10, 12, 15, 17, 19, 22, 24, 26, 60].map((days) => ride(days))
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

async function reportOf(workoutId: string) {
  h.queueEmail.mockClear()
  const result = await queueWorkoutInsightEmail({
    workoutId,
    triggerType: 'on-workout-received'
  })
  expect(result).toEqual({ queued: true, templateKey: 'WorkoutReceived' })
  return h.queueEmail.mock.lastCall![0].props.report
}

it('reports on a planned interval session from everything that is stored about it', async () => {
  const planned = (days: number, title: string, overrides: object = {}) =>
    prisma.plannedWorkout.create({
      data: {
        userId,
        externalId: crypto.randomUUID(),
        date: calendarDay(days),
        title,
        type: 'Ride',
        durationSec: 3600,
        tss: 80,
        ...overrides
      }
    })
  const plan = await planned(0, '3 x 10')
  await planned(1, 'Done already', { completed: true, completionStatus: 'COMPLETED' })
  // Rows from before the column had a default
  await planned(2, 'Easy spin', { completed: null, tss: 30 })
  await prisma.event.createMany({
    data: [
      { userId, title: 'Club race', date: calendarDay(10), priority: 'C' },
      { userId, title: 'Gran Fondo', date: calendarDay(40), priority: 'A' }
    ]
  })

  const blocks = [600, 600, 300, 600, 300, 600, 600].flatMap((seconds, index) =>
    Array.from({ length: seconds }, () => (index % 2 ? 265 : 120))
  )
  const workout = await prisma.workout.create({
    data: {
      ...ride(0),
      title: '3 x 10',
      plannedWorkoutId: plan.id,
      tss: 82,
      streamsV2: {
        create: {
          time: blocks.map((_, index) => index),
          watts: blocks,
          heartrate: blocks.map((watts) => (watts > 200 ? 165 : 125))
        }
      }
    }
  })
  await prisma.personalBest.create({
    data: {
      userId,
      workoutId: workout.id,
      type: 'POWER_10M',
      category: 'CYCLE',
      value: 265,
      unit: 'W',
      date: start
    }
  })

  const report = await reportOf(workout.id)

  expect(report).toMatchObject({
    headline: 'New personal best over 10 min',
    shape: { label: 'Your power through the session' },
    plan: {
      rows: [
        { planned: '1:00 h', done: '1:00 h' },
        { planned: '80', done: '82' }
      ]
    },
    efforts: [
      { label: '1. 10:00', value: '265 W · 165 bpm' },
      { label: '2. 10:00', value: '265 W · 165 bpm' },
      { label: '3. 10:00', value: '265 W · 165 bpm' }
    ],
    next: { title: 'Easy spin' },
    event: 'Gran Fondo is in 40 days.'
  })
  expect(report.stats).toContainEqual(
    expect.objectContaining({ label: 'Load', value: '82', usual: 'usually 60' })
  )
  expect(report.week.fitness).toHaveLength(3)
  expect(report.findings.map(({ title }: any) => title)).toContain('3 even efforts')
})

it('leaves out what is not known about a first workout', async () => {
  const other = await prisma.user.create({
    data: { email: `${crypto.randomUUID()}@example.test`, aiAutoAnalyzeWorkouts: false }
  })
  try {
    const workout = await prisma.workout.create({
      data: {
        ...ride(0),
        userId: other.id,
        distanceMeters: null,
        averageWatts: null,
        averageHr: null,
        tss: null
      }
    })
    const report = await reportOf(workout.id)
    expect(report).toMatchObject({ headline: '1:00 h of training done' })
    for (const part of ['shape', 'zones', 'plan', 'efforts', 'week', 'next', 'event'])
      expect(report[part], part).toBeUndefined()
    expect(report.findings.map(({ title }: any) => title)).toEqual(['Comparisons start soon'])
  } finally {
    await prisma.user.delete({ where: { id: other.id } })
  }
})
