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
