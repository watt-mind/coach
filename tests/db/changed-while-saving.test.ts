import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { nutritionRepository } from '../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { metabolicService } from '../../server/utils/services/metabolicService'
import { editWorkout } from '../../server/utils/services/workoutEditService'
import { saveWorkoutAnalysis } from '../../server/utils/workout-analysis-result'

vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

const userId = 'changed-while-saving-user'
const day = (key: string) => new Date(`${key}T00:00:00Z`)
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

beforeEach(async () => {
  await clear()
  await prisma.user.create({
    data: { id: userId, email: 'changed-while-saving@example.test', ftp: 250, weight: 70 }
  })
  await prisma.plannedWorkout.create({
    data: {
      id: 'saving-plan',
      userId,
      externalId: 'saving-plan',
      date: day('2027-03-02'),
      title: 'Ride',
      type: 'Ride',
      durationSec: 3600,
      workIntensity: 0.7
    }
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

const replan = (data: object) =>
  prisma.plannedWorkout.update({ where: { id: 'saving-plan' }, data })

describe('a fueling calculation that another one overtook', () => {
  const [first, second] = [day('2027-03-01'), day('2027-03-02')]
  const read = () =>
    prisma.nutrition.findUniqueOrThrow({ where: { userId_date: { userId, date: second } } })
  /** Runs `change` after the calculation of the range has read everything. */
  const calculateRange = async (change: () => Promise<unknown>) => {
    const save = metabolicService.saveFuelingPlan
    vi.spyOn(metabolicService, 'saveFuelingPlan').mockImplementationOnce(async (...args) => {
      await change()
      return save.apply(metabolicService, args)
    })
    return metabolicService.calculateFuelingPlansForRange(userId, first, second)
  }

  it.each([true, false])('does not save over newer targets (stored before: %s)', async (stored) => {
    if (stored) await metabolicService.calculateFuelingPlansForRange(userId, first, second)
    let newer = 0
    const plans = await calculateRange(async () => {
      await replan({ durationSec: 14_400 })
      await metabolicService.calculateDayFuelingPlan(userId, second, true)
      newer = (await read()).carbsGoal!
    })
    const { carbsGoal } = await read()
    expect(carbsGoal).toBe(newer)
    expect(plans.get('2027-03-02')!.plan.dailyTotals.carbs).toBe(newer)
  })

  it('keeps the goals of a day that the athlete locks meanwhile', async () => {
    await metabolicService.calculateFuelingPlansForRange(userId, first, second)
    const plans = await calculateRange(async () => {
      const data = { isManualLock: true, caloriesGoal: 1234 }
      await prisma.nutrition.update({ where: { userId_date: { userId, date: second } }, data })
    })
    expect(await read()).toMatchObject({ isManualLock: true, caloriesGoal: 1234 })
    expect(plans.get('2027-03-02')).toMatchObject({ skipped: true, reason: 'MANUAL_LOCK' })
  })

  it('takes back the analysis in the write that stores the new targets', async () => {
    await metabolicService.calculateDayFuelingPlan(userId, second, true)
    await prisma.nutrition.update({
      where: { userId_date: { userId, date: second } },
      data: { aiAnalysisStatus: 'COMPLETED', aiAnalyzedAt: new Date(), adherenceScore: 9 }
    })
    await replan({ durationSec: 14_400 })
    const mark = vi.spyOn(nutritionRepository, 'markAnalysisOutdated')
    await metabolicService.calculateDayFuelingPlan(userId, second, true)
    expect(mark).not.toHaveBeenCalled()
    expect(await read()).toMatchObject({ aiAnalysisStatus: 'OUTDATED', adherenceScore: null })
  })
})

describe('the analysis of a workout', () => {
  const id = 'saving-workout'
  const read = () => prisma.workout.findUniqueOrThrow({ where: { id } })
  const answer = { aiAnalysis: 'As planned', overallScore: 8 }

  beforeEach(async () => {
    await prisma.workout.create({
      data: {
        id,
        userId,
        source: 'manual',
        externalId: id,
        type: 'Ride',
        title: 'Ride',
        date: new Date('2026-03-02T10:00:00Z'),
        durationSec: 3600,
        notes: 'Tired legs',
        plannedWorkoutId: 'saving-plan',
        aiAnalysisStatus: 'PROCESSING'
      }
    })
  })

  it.each([
    ['another session', { durationSec: 5400 }, 'MANUAL', 'OUTDATED'],
    // Kept, so that the next sync does not pay for a second one
    ['another session', { durationSec: 5400 }, 'AUTOMATIC', 'OUTDATED'],
    ['another title', { title: 'Easy ride' }, 'AUTOMATIC', 'COMPLETED']
  ] as const)(
    'notices %s that is planned right before the save: %j, %s',
    async (_name, change, source, expected) => {
      const readPlan = await prisma.plannedWorkout.findUniqueOrThrow({
        where: { id: 'saving-plan' }
      })
      const update = workoutRepository.updateAnalysis
      vi.spyOn(workoutRepository, 'updateAnalysis').mockImplementationOnce(async (...args) => {
        await replan(change)
        return update.apply(workoutRepository, args)
      })
      const saved = await saveWorkoutAnalysis(await read(), new Date(), answer, source, readPlan)

      expect(saved).toBe(expected)
      expect(await read()).toMatchObject({
        aiAnalysis: 'As planned',
        aiAnalysisStatus: expected,
        overallScore: expected === 'COMPLETED' ? 8 : null
      })
    }
  )

  it.each([
    ['Fresh legs', 'OUTDATED'],
    ['Tired  legs', 'COMPLETED']
  ])('follows a correction that only changes the note to "%s"', async (notes, expected) => {
    await prisma.workout.update({
      where: { id },
      data: { ...answer, aiAnalysisStatus: 'COMPLETED', aiAnalyzedAt: new Date() }
    })
    await editWorkout(userId, await read(), {}, { notes })
    expect(await read()).toMatchObject({
      notes,
      aiAnalysisStatus: expected,
      overallScore: expected === 'COMPLETED' ? 8 : null
    })
  })
})
