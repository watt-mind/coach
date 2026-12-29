import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { planningTools } from '../../server/utils/ai-tools/planning'
import { describeToolWarning } from '../../server/utils/chat/answer-texts'
import { prisma } from '../../server/utils/db'

vi.mock('../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshStoredFuelingPlans: vi.fn()
}))

const userId = 'chat-load-warning-user'
const DAY_MS = 86400000
const tools = planningTools(userId, 'UTC', { aiRequireToolApproval: false } as any) as any
const call = { toolCallId: '1', messages: [] }

// The week after next, so that no session falls into the running one.
const today = new Date(new Date().toISOString().slice(0, 10))
const monday = new Date(today.getTime() + (14 - ((today.getUTCDay() + 6) % 7)) * DAY_MS)
const dayOf = (offset: number) =>
  new Date(monday.getTime() + offset * DAY_MS).toISOString().slice(0, 10)

const record = (id: string, daysAgo: number, minutes: number) =>
  prisma.workout.create({
    data: {
      id: `chat-load-${id}`,
      userId,
      type: 'Run',
      title: id,
      date: new Date(Date.now() - daysAgo * DAY_MS),
      durationSec: minutes * 60,
      tss: minutes,
      source: 'manual',
      externalId: id
    }
  })
const plan = (offset: number, minutes: number, more = {}) =>
  tools.create_planned_workout.execute(
    {
      date: dayOf(offset),
      title: `Day ${offset}`,
      type: 'Run',
      duration_minutes: minutes,
      tss: minutes,
      generate_structure: false,
      ...more
    },
    call
  )

beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({ data: { id: userId, email: 'chat-load-warning@example.test' } })
  for (const [index, daysAgo] of [5, 12, 19, 26].entries()) await record(`${index}`, daysAgo, 50)
})
afterAll(() => prisma.user.deleteMany({ where: { id: userId } }))

it('saves a run that is far too long, and warns with the numbers', async () => {
  const result = await plan(5, 150)
  expect(result.success).toBe(true)
  expect(result.training_load_warning).toMatch(/lasts 150 minutes.* 50 minutes/)
  expect(await prisma.plannedWorkout.count({ where: { userId, durationSec: 9000 } })).toBe(1)
})

it('warns when the week gets too long, and not for a usual one or a race', async () => {
  for (const offset of [0, 1, 2, 3]) {
    expect((await plan(offset, 60)).training_load_warning).toBeUndefined()
  }
  expect((await plan(6, 240, { type: 'Race' })).training_load_warning).toBeUndefined()
  const result = await plan(4, 120, { type: 'Ride' })
  expect(result.training_load_warning).toContain('now has 360 minutes of training, against 54')
})

it('warns for a longer session, and not for a shorter one', async () => {
  const { workout_id } = await plan(5, 60)
  const change = (duration_minutes: number) =>
    tools.update_planned_workout.execute({ workout_id, duration_minutes }, call)
  expect((await change(180)).training_load_warning).toContain('lasts 180 minutes')
  expect((await change(150)).training_load_warning).toBeUndefined()
})

it('warns when a long run moves to an earlier week', async () => {
  const { workout_id, start_time } = await plan(26, 105)
  const result = await tools.reschedule_planned_workout.execute(
    {
      workout_id,
      current_date: dayOf(26),
      current_time_of_day: start_time,
      new_date: dayOf(-2)
    },
    call
  )
  expect(result.success).toBe(true)
  expect(result.training_load_warning).toContain('lasts 105 minutes')
})

it('warns once for a week that is over, unless much more is added, and not for a rest day', async () => {
  for (const offset of [0, 1, 2, 3]) await plan(offset, 60)
  const add = async (offset: number, minutes: number, type = 'Ride') =>
    Boolean((await plan(offset, minutes, { type })).training_load_warning)
  expect(await add(4, 100)).toBe(true)
  expect(await add(5, 20)).toBe(false)
  expect(await add(5, 90, 'Rest')).toBe(false)
  expect(await add(6, 90)).toBe(true)
})

it('counts a workout of Sunday evening to the week that ends (Los Angeles)', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-17T20:00:00Z') })
  try {
    await prisma.workout.deleteMany({ where: { userId } })
    // Sunday, 17:00 in Los Angeles
    await record('sunday', 2 + 20 / 24, 200)
    const local = planningTools(userId, 'America/Los_Angeles', {} as any) as any
    const result = await local.create_planned_workout.execute(
      {
        date: '2027-03-18',
        title: 'Ride',
        type: 'Ride',
        duration_minutes: 60,
        tss: 50,
        generate_structure: false
      },
      call
    )
    expect(result.success).toBe(true)
    expect(result.training_load_warning).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('says nothing without a recent recording', async () => {
  await prisma.workout.deleteMany({ where: { userId } })
  expect((await plan(5, 200)).training_load_warning).toBeUndefined()
})

it('warns for a target of a plan week far above the usual', async () => {
  const week = { startDate: monday, endDate: new Date(monday.getTime() + 6 * DAY_MS) }
  const created = await prisma.trainingPlan.create({
    data: {
      userId,
      strategy: 'LINEAR',
      startDate: week.startDate,
      targetDate: week.endDate,
      blocks: {
        create: {
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          startDate: week.startDate,
          durationWeeks: 1,
          weeks: {
            create: { weekNumber: 1, ...week, volumeTargetMinutes: 200, tssTarget: 160 }
          }
        }
      }
    },
    include: { blocks: { include: { weeks: true } } }
  })
  const week_id = created.blocks[0]!.weeks[0]!.id
  const change = (volume_target_minutes: number) =>
    tools.update_training_week.execute({ week_id, volume_target_minutes }, call)
  expect((await change(240)).training_load_warning).toBeUndefined()
  expect((await change(600)).training_load_warning).toContain('target is now 600 minutes')
  expect((await change(500)).training_load_warning).toBeUndefined()
  // Within the target that the week has by now, without a session linked to it.
  expect((await plan(1, 400, { type: 'Ride' })).training_load_warning).toBeUndefined()
})

it('warns when two small additions of one step cross the limit together', async () => {
  // The limit of that week is 264 or 290 minutes, by the weekday of today: one addition stays
  // below both, whichever is read first.
  for (const offset of [0, 1, 2, 3]) await plan(offset, 55, { type: 'Ride' })
  const turn = planningTools(userId, 'UTC', { aiRequireToolApproval: false } as any) as any
  const results = await Promise.all(
    [4, 5].map((offset) =>
      turn.create_planned_workout.execute(
        {
          date: dayOf(offset),
          title: `Small ${offset}`,
          type: 'Ride',
          duration_minutes: 40,
          tss: 20,
          generate_structure: false
        },
        call
      )
    )
  )
  const warnings = results.map((result) => result.training_load_warning).filter(Boolean)
  expect(warnings.length).toBeGreaterThan(0)
  expect(warnings[0]).toContain('now has 300 minutes')
  // The wording of the tool is the one that answers without a model can translate.
  expect(describeToolWarning('de', { training_load_warning: warnings[0] })).toContain(
    'hat jetzt 300 Minuten'
  )
})

it('gives two new sessions of one step different start times', async () => {
  await prisma.user.update({ where: { id: userId }, data: { defaultWorkoutStartTime: '07:00' } })
  const results = await Promise.all(
    ['Ride', 'Gym'].map((type) => plan(1, 45, { type, title: type }))
  )
  expect(new Set(results.map((result) => result.start_time)).size).toBe(2)
})
