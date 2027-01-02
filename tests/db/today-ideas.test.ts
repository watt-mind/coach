import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { getRepeatableWorkouts, getTodayIdeas } from '../../server/utils/today-ideas'
import { getUserLocalDate } from '../../server/utils/date'

const userId = 'today-ideas-user'
const DAY_MS = 86_400_000
const steps = { steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.65 } }] }
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const today = () => getUserLocalDate('UTC')
const plan = (id: string, daysAhead: number, more = {}) =>
  prisma.plannedWorkout.create({
    data: {
      id,
      userId,
      externalId: id,
      title: id,
      type: 'Ride',
      date: new Date(today().getTime() + daysAhead * DAY_MS),
      durationSec: 3600,
      tss: 45,
      workIntensity: 0.65,
      structuredWorkout: steps,
      ...more
    }
  })
const record = (id: string, date: Date, more = {}) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      externalId: id,
      source: 'fit_file',
      title: id,
      type: 'Ride',
      date,
      durationSec: 3600,
      tss: 45,
      ...more
    }
  })

describe('ideas for a day without a planned workout', () => {
  beforeEach(async () => {
    await clear()
    await prisma.user.create({
      data: { id: userId, email: 'today-ideas@example.test', timezone: 'UTC' }
    })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('brings the steps of the next session, the library and a past plan', async () => {
    await plan('tomorrow', 1)
    await plan('done', -5, { completed: true, category: 'RACE_B' })
    await record('ride', new Date(today().getTime() - 5 * DAY_MS), { plannedWorkoutId: 'done' })
    await prisma.workoutTemplate.create({
      data: { userId, title: 'saved', type: 'Ride', durationSec: 3600, structuredWorkout: steps }
    })
    const { ideas, recorded } = await getTodayIdeas(userId)
    expect(recorded).toEqual([])
    expect(ideas.map(({ source, title }) => [source, title])).toEqual([
      ['plan', 'tomorrow'],
      ['library', 'saved'],
      ['recent', 'done']
    ])
    expect(ideas.every(({ structuredWorkout }) => (structuredWorkout as any).steps.length)).toBe(
      true
    )
    // A race that is done again is no race
    expect(ideas[2]).toMatchObject({ id: 'ride', category: null })
    expect(await getRepeatableWorkouts(userId)).toHaveLength(1)
  })

  it('has none when a workout is planned, but on a rest day or after skipping it', async () => {
    await plan('today', 0)
    expect((await getTodayIdeas(userId)).ideas).toEqual([])
    await prisma.plannedWorkout.update({
      where: { id: 'today' },
      data: { completionStatus: 'SKIPPED' }
    })
    expect((await getTodayIdeas(userId)).ideas.length).toBeGreaterThan(0)
  })

  it('tells what was recorded today, but for a walk or a commute', async () => {
    await record('walk', today(), { type: 'Walk' })
    await record('to work', today(), { commute: true })
    expect((await getTodayIdeas(userId)).recorded).toEqual([])
    await record('spontaneous', today())
    const answer = await getTodayIdeas(userId)
    expect(answer.recorded).toMatchObject([{ id: 'spontaneous', durationSec: 3600, tss: 45 }])
    expect(answer.ideas).toEqual([])
  })

  it('offers only easy ones when the HRV of today is below the usual range', async () => {
    await prisma.wellness.createMany({
      data: Array.from({ length: 12 }, (_, ago) => ({
        userId,
        date: new Date(today().getTime() - ago * DAY_MS),
        hrv: ago === 0 ? 40 : 70 + (ago % 3)
      }))
    })
    await plan('hard', 1, { workIntensity: 0.95 })
    const { easyBecause, ideas } = await getTodayIdeas(userId)
    expect(easyBecause).toBe('recovery')
    expect(ideas.map(({ source }) => source)).not.toContain('plan')
  })

  it('offers only easy ones when the coach advises rest', async () => {
    await plan('hard', 1, { workIntensity: 0.95 })
    const advise = (status: string) =>
      prisma.activityRecommendation.create({
        data: {
          userId,
          date: today(),
          recommendation: 'rest',
          confidence: 1,
          reasoning: '',
          status
        }
      })
    await advise('COMPLETED')
    const { easyBecause, ideas } = await getTodayIdeas(userId)
    expect(easyBecause).toBe('advice')
    expect(ideas.map(({ source }) => source)).not.toContain('plan')
    await advise('DISMISSED')
    expect((await getTodayIdeas(userId)).easyBecause).toBeNull()
  })
})
