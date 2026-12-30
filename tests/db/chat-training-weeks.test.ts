import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { planningTools } from '../../server/utils/ai-tools/planning'
import { weekGenerationTools } from '../../server/utils/ai-tools/week-generation'
import { pinApprovalTargets, refuseChangedRecord } from '../../server/utils/chat/approval-pins'
import { prisma } from '../../server/utils/db'
import { calendarWeekOf, shiftDay } from '../../server/utils/plans/start-week-generation'

const { dispatchTask } = vi.hoisted(() => ({
  dispatchTask: vi.fn(async (..._args: any[]) => ({ id: 'job' }))
}))
vi.mock('../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshStoredFuelingPlans: vi.fn()
}))
vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../server/utils/task-run-events', () => ({ publishTaskRunStartedEvent: vi.fn() }))
vi.mock('../../server/utils/task-dispatcher', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  dispatchTask,
  listActiveTaskRuns: async () => []
}))

const userId = 'chat-training-weeks-user'
const tools = planningTools(userId, 'UTC', { aiRequireToolApproval: false } as any) as any
const call = { toolCallId: '1', messages: [] }
const { start } = calendarWeekOf(shiftDay(new Date().toISOString().slice(0, 10), 14))
const end = shiftDay(start, 6)
let weekId: string

beforeEach(async () => {
  dispatchTask.mockClear()
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({ data: { id: userId, email: 'chat-training-weeks@example.test' } })
  const goal = await prisma.goal.create({
    data: { userId, type: 'EVENT', title: 'Race', priority: 'HIGH' }
  })
  const plan = await prisma.trainingPlan.create({
    data: {
      userId,
      goalId: goal.id,
      status: 'ACTIVE',
      strategy: 'LINEAR',
      startDate: new Date(shiftDay(start, -7)),
      targetDate: new Date(end),
      blocks: {
        create: {
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          startDate: new Date(shiftDay(start, -7)),
          durationWeeks: 2,
          weeks: {
            create: [
              {
                weekNumber: 1,
                startDate: new Date(shiftDay(start, -7)),
                endDate: new Date(shiftDay(start, -1)),
                volumeTargetMinutes: 200,
                tssTarget: 150
              },
              {
                weekNumber: 2,
                startDate: new Date(`${start}T09:00:00Z`),
                endDate: new Date(`${end}T09:00:00Z`),
                volumeTargetMinutes: 300,
                tssTarget: 220
              }
            ]
          }
        }
      }
    },
    include: { blocks: { include: { weeks: true } } }
  })
  weekId = plan.blocks[0]!.weeks.find((week) => week.weekNumber === 2)!.id
})
afterAll(() => prisma.user.deleteMany({ where: { id: userId } }))

it('finds a coming plan week without workouts by any of its days', async () => {
  for (const date of [start, shiftDay(start, 3), end]) {
    expect((await tools.get_current_plan.execute({ date }, call)).plan).toMatchObject({
      week_id: weekId,
      week_start: start,
      week_end: end,
      target_minutes: 300,
      target_tss: 220,
      workout_count: 0
    })
  }
})

it('generates the plan week of the dates, also one that starts at a time of day', async () => {
  const { generate_training_week } = weekGenerationTools(userId, 'UTC') as any
  await generate_training_week.execute({ start_date: start, end_date: end }, call)
  expect(dispatchTask.mock.calls[0]![1]).toMatchObject({ trainingWeekId: weekId })
})

const addSessions = async (day: string) => {
  const session = (id: string, data: object = {}) =>
    prisma.plannedWorkout.create({
      data: {
        id: `${userId}-${id}`,
        externalId: id,
        userId,
        date: new Date(day),
        title: id,
        managedBy: 'COACH_WATTS',
        ...data
      }
    })
  await session('generated')
  await session('own', { managedBy: 'USER' })
  await session('of-plan', { trainingWeekId: weekId })
  // Publishing replaced its external ID, so only the recommendation tells what it is.
  await session('12345')
  await session('declined')
  for (const [id, userAccepted] of [
    ['12345', true],
    ['declined', false]
  ] as const) {
    await prisma.activityRecommendation.create({
      data: {
        userId,
        date: new Date(day),
        recommendation: 'modify',
        confidence: 1,
        reasoning: '',
        userAccepted,
        plannedWorkoutId: `${userId}-${id}`
      }
    })
  }
}
const keptBy = async (start_date: string) => {
  const { generate_training_week } = weekGenerationTools(userId, 'UTC') as any
  await generate_training_week.execute({ start_date, end_date: shiftDay(start_date, 6) }, call)
  const { anchorWorkoutIds } = dispatchTask.mock.calls[0]![1]
  return anchorWorkoutIds.map((id: string) => id.slice(userId.length + 1)).sort()
}

it('keeps the sessions outside the plan in a plan week, also on its first day', async () => {
  await addSessions(start)
  expect(await keptBy(start)).toEqual(['12345', 'declined', 'generated'])
})

it('keeps only accepted recommendations where there is no plan', async () => {
  const later = shiftDay(start, 7)
  await addSessions(later)
  expect(await keptBy(later)).toEqual(['12345'])
})

it('decides by day when a plan covers only a part of the calendar week', async () => {
  await prisma.trainingWeek.update({
    where: { id: weekId },
    data: { startDate: new Date(shiftDay(start, 2)), endDate: new Date(shiftDay(start, 8)) }
  })
  await addSessions(shiftDay(start, 7))
  expect(await keptBy(shiftDay(start, 7))).toEqual(['12345', 'declined', 'generated'])
  dispatchTask.mockClear()
  await prisma.plannedWorkout.updateMany({
    where: { userId },
    data: { date: new Date(shiftDay(start, 10)) }
  })
  expect(await keptBy(shiftDay(start, 7))).toEqual(['12345'])
})

it('takes no week off that was moved to other days after the athlete saw it', async () => {
  const args = { week_id: weekId, volume_target_minutes: 0 }
  const [approval] = await pinApprovalTargets(userId, [
    { toolCallId: '1', toolName: 'update_training_week', args }
  ])
  const approve = () =>
    tools.update_training_week.execute(args, {
      ...call,
      context: { refuseIfChanged: (record: unknown) => refuseChangedRecord(approval!, record) }
    })
  const move = (days: number) =>
    prisma.trainingWeek.update({
      where: { id: weekId },
      data: { startDate: new Date(shiftDay(start, days)), endDate: new Date(shiftDay(end, days)) }
    })

  await move(7)
  expect(await approve()).toMatchObject({ success: false })
  const target = () => prisma.trainingWeek.findUniqueOrThrow({ where: { id: weekId } })
  expect((await target()).volumeTargetMinutes).toBe(300)

  await move(0)
  expect(await approve()).toMatchObject({ success: true })
  expect((await target()).volumeTargetMinutes).toBe(0)
})
