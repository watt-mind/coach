import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { goalTools } from '../../server/utils/ai-tools/goals'
import { planningTools } from '../../server/utils/ai-tools/planning'
import { workoutTools } from '../../server/utils/ai-tools/workouts'
import {
  pinApprovalTargets,
  refuseChangedRecord,
  refuseChangedTarget
} from '../../server/utils/chat/approval-pins'
import { prisma } from '../../server/utils/db'

vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'job-1' }))
}))

const userId = 'chat-goal-tools-user'
const settings = { aiRequireToolApproval: true } as any
const tools: Record<string, any> = {
  ...workoutTools(userId, 'UTC', settings),
  ...planningTools(userId, 'UTC', settings),
  ...goalTools(userId, 'UTC')
}
/** Runs a tool as an approved action of a turn, after `change`. */
async function approve(toolName: string, args: any, change?: () => Promise<unknown>) {
  const [approval] = await pinApprovalTargets(userId, [{ toolCallId: 'c', toolName, args }])
  await change?.()
  return (
    (await refuseChangedTarget(userId, approval!)) ??
    tools[toolName].execute(args, {
      toolCallId: 'c',
      messages: [],
      context: {
        lineageId: 'turn-1',
        refuseIfChanged: (record: unknown) => refuseChangedRecord(approval!, record)
      }
    })
  )
}
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'chat-goals@example.test' } })
})
afterAll(clear)

it('creates a race with its goal, and moves both with the race', async () => {
  const race = { title: 'City Marathon', date: '2097-04-14', race_type: 'Marathon' }
  const { event } = await approve('create_event', race)
  expect((await approve('create_event', race)).event.event_id).toBe(event.event_id)
  const goalArgs = { title: 'Finish strong', type: 'EVENT', event_ids: [event.event_id] }
  const { goal } = await approve('create_goal', goalArgs)
  expect((await approve('create_goal', goalArgs)).goal.goal_id).toBe(goal.goal_id)

  const move = { event_id: event.event_id, event_title: 'City Marathon', date: '2097-04-21' }
  await expect(approve('update_event', move)).resolves.toMatchObject({
    success: true,
    event: { date: '2097-04-21' }
  })

  await expect(tools.get_goals_and_events.execute({}, {})).resolves.toMatchObject({
    goals: [{ goal_id: goal.goal_id, target_date: '2097-04-21', event_ids: [event.event_id] }],
    events: [{ event_id: event.event_id, date: '2097-04-21', priority: 'B' }]
  })
  const again = { ...move, date: '2097-05-05' }
  const rename = () =>
    prisma.event.update({ where: { id: event.event_id }, data: { title: 'City Run' } })
  await expect(approve('update_event', again, rename)).resolves.toMatchObject({ success: false })
})

it('changes the target of a goal, unless it was changed since', async () => {
  const { goal } = await approve('create_goal', {
    title: 'Weekly hours',
    type: 'CONSISTENCY',
    metric: 'Hours',
    target_value: 6
  })
  const change = { goal_id: goal.goal_id, goal_title: 'Weekly hours', target_value: 8 }
  await expect(approve('update_goal', change)).resolves.toMatchObject({
    goal: { target_value: 8 }
  })
  const edit = () => prisma.goal.update({ where: { id: goal.goal_id }, data: { targetValue: 5 } })
  await expect(approve('update_goal', { ...change, target_value: 9 }, edit)).resolves.toMatchObject(
    { success: false }
  )
})

it('logs a workout once, links it to its session, unlinks it and deletes it', async () => {
  const plan = await prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: 'chat-goal-plan',
      title: 'Easy run',
      type: 'Run',
      date: new Date('2026-03-04'),
      durationSec: 1800
    }
  })
  const entry = { title: 'Lunch Run', date: '2026-03-04', duration_seconds: 1800, type: 'running' }
  const { workout } = await approve('create_manual_workout', entry)
  expect((await approve('create_manual_workout', entry)).workout.id).toBe(workout.id)
  expect(workout.type).toBe('Run')

  const isDone = async () =>
    (await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: plan.id } })).completed
  const link = {
    workout_id: workout.id,
    workout_title: 'Lunch Run',
    planned_workout_id: plan.id,
    planned_workout_title: 'Easy run'
  }
  await expect(approve('update_workout_plan_link', link)).resolves.toMatchObject({ success: true })
  await expect(isDone()).resolves.toBe(true)
  await expect(
    approve('update_workout_plan_link', { ...link, planned_workout_id: null })
  ).resolves.toMatchObject({ success: true })
  await expect(isDone()).resolves.toBe(false)

  const removal = { workout_id: workout.id, current_date: '2026-03-04' }
  await expect(approve('delete_workout', removal)).resolves.toMatchObject({ success: true })
  await expect(prisma.workout.count({ where: { userId } })).resolves.toBe(0)
})
