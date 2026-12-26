import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getCalendarActivityDateKey } from '../../app/utils/calendar'
import { getCalendarDataForUser } from '../../server/utils/calendar-data'
import { prisma } from '../../server/utils/db'

const userId = 'calendar-milestones'
const timezone = 'America/Los_Angeles'
// 10 January, 19:30 in Los Angeles
const evening = new Date('2026-01-11T03:30:00Z')

describe('personal bests and thresholds in the calendar', () => {
  const clean = () => prisma.user.deleteMany({ where: { id: userId } })

  beforeAll(async () => {
    await clean()
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.com`, timezone } })
    const { id: workoutId } = await prisma.workout.create({
      data: {
        userId,
        externalId: userId,
        source: 'manual',
        title: 'Evening run',
        type: 'Run',
        date: evening,
        durationSec: 1500
      }
    })
    const best = { userId, category: 'RUN', unit: 's' }
    await prisma.personalBest.createMany({
      data: [
        { ...best, type: 'RUN_5K', value: 1500, date: evening, workoutId },
        // Entered by hand: only a day
        { ...best, type: 'RUN_10K', value: 3200, date: new Date('2026-01-10T00:00:00Z') }
      ]
    })
    await prisma.metricHistory.createMany({
      data: [
        { userId, type: 'LTHR', value: 170, date: evening, workoutId },
        // Changed in the settings: the time of the change
        { userId, type: 'FTP', value: 250, date: evening }
      ]
    })
  })

  afterAll(async () => {
    await clean()
    await prisma.$disconnect()
  })

  it('tells which activities complete a plan together (CW-1430)', async () => {
    const day = new Date('2026-01-07T00:00:00Z')
    const plans = await Promise.all(
      ['one', 'two'].map((externalId) =>
        prisma.plannedWorkout.create({
          data: {
            userId,
            externalId,
            date: day,
            title: externalId,
            durationSec: 3600,
            structuredWorkout: { steps: [{ durationSeconds: 3600 }] }
          }
        })
      )
    )
    await prisma.workout.createMany({
      data: [plans[0]!, plans[0]!, plans[1]!].map(({ id }, index) => ({
        userId,
        externalId: `part-${index}`,
        source: 'manual',
        title: `part-${index}`,
        date: new Date('2026-01-07T20:00:00Z'),
        durationSec: 1800,
        plannedWorkoutId: id
      }))
    })
    const result = (await getCalendarDataForUser(userId, day, day)) as any
    const list: any[] = Array.isArray(result) ? result : result.activities
    const parts = list.filter(({ title }) => title.startsWith('part-'))
    expect(Object.fromEntries(parts.map((part) => [part.title, part.sharesPlan]))).toEqual({
      'part-0': true,
      'part-1': true,
      'part-2': false
    })
    // The weekly zones compare against the steps of a linked plan (CW-1441)
    expect(parts[0].linkedPlannedWorkout.structuredWorkout).toEqual({
      steps: [{ durationSeconds: 3600 }]
    })
    await prisma.workout.deleteMany({ where: { userId, externalId: { startsWith: 'part-' } } })
  })

  it('shows each day of a race whose goal has no deadline (CW-1451)', async () => {
    const [start, end] = [new Date('2026-12-31'), new Date('2027-01-02')]
    const events = { create: { userId, title: 'Stage race', date: start, endDate: end } }
    await prisma.goal.create({ data: { userId, type: 'PERFORMANCE', title: 'FTP', events } })
    const result = (await getCalendarDataForUser(userId, start, end)) as any
    const list: any[] = Array.isArray(result) ? result : result.activities
    expect(
      list
        .filter(({ source }) => source === 'goal')
        .map(({ title, date }) => [title, date.slice(0, 10)])
    ).toEqual([
      ['Stage race', '2026-12-31'],
      ['Stage race', '2027-01-01'],
      ['Stage race', '2027-01-02']
    ])
  })

  it('are on the day of the workout they come from', async () => {
    const activities = (await getCalendarDataForUser(
      userId,
      new Date('2026-01-05T00:00:00Z'),
      new Date('2026-01-18T00:00:00Z')
    )) as any
    const list: any[] = Array.isArray(activities) ? activities : activities.activities
    const days = list
      .filter(({ source }) => ['completed', 'pb', 'threshold'].includes(source))
      .map((activity) => [
        activity.metric ?? activity.source,
        getCalendarActivityDateKey(activity, timezone)
      ])

    expect(Object.fromEntries(days)).toEqual({
      completed: '2026-01-10',
      RUN_5K: '2026-01-10',
      RUN_10K: '2026-01-10',
      LTHR: '2026-01-10',
      FTP: '2026-01-10'
    })
  })
})
