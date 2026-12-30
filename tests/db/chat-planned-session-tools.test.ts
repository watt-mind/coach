import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { planningTools } from '../../server/utils/ai-tools/planning'
import {
  pinApprovalTargets,
  refuseChangedRecord,
  refuseChangedTarget
} from '../../server/utils/chat/approval-pins'
import { writeCanonicalPlannedWorkoutStructure } from '../../server/utils/canonical-planned-workout-write'
import { prisma } from '../../server/utils/db'
import { deleteIntervalsPlannedWorkout } from '../../server/utils/intervals'
import { NO_INTEGRATION_ERROR } from '../../server/utils/intervals-sync'
import { dispatchTask } from '../../server/utils/task-dispatcher'
import { plannedWorkoutRepository } from '../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deleteIntervalsPlannedWorkout: vi.fn()
}))
vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'job-1' }))
}))
vi.mock('../../server/utils/quotas/engine', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkQuota: vi.fn(async () => ({}))
}))
vi.mock('../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshStoredFuelingPlans: vi.fn()
}))

const userId = 'chat-planned-session-user'
const [ride, run] = ['chat-session-ride', 'chat-session-run']
const tools = planningTools(userId, 'UTC', { aiRequireToolApproval: false } as any) as any
const call = (name: string, args: object, context = {}) =>
  tools[name].execute(args, { toolCallId: '1', messages: [], context })
const day = (key: string) => new Date(`${key}T00:00:00Z`)
const read = (id: string) => prisma.plannedWorkout.findUnique({ where: { id } })
const change = (id: string, data: object) => prisma.plannedWorkout.update({ where: { id }, data })
const plan = (id: string, values: object) =>
  prisma.plannedWorkout.create({
    data: {
      id,
      userId,
      externalId: id,
      title: id,
      type: 'Ride',
      date: day('2027-03-02'),
      durationSec: 3600,
      ...values
    }
  })
const clear = async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}

beforeEach(async () => {
  vi.restoreAllMocks()
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'chat-session@example.test' } })
  await plan(ride, { startTime: '08:00' })
  await plan(run, { type: 'Run', date: day('2027-03-04') })
})
afterAll(clear)

describe('an approved removal from the plan', () => {
  const approve = async (toolName: string) => {
    const args = { workout_id: ride }
    const [approval] = await pinApprovalTargets(userId, [{ toolCallId: 'c', toolName, args }])
    return approval as any
  }
  const context = (approval: any) => ({
    refuseIfChanged: (record: unknown) => refuseChangedRecord(approval, record)
  })
  const names = ['delete_planned_workout', 'delete_workout', 'skip_planned_workout']

  it.each(names)('%s does not run for another session', async (name) => {
    const approval = await approve(name)
    await change(ride, { title: 'Race', date: day('2027-03-07') })

    expect(await refuseChangedTarget(userId, approval)).toMatchObject({ success: false })
    const result = await call(name, approval.args, context(approval))
    expect(result.success).toBe(false)
    expect(await read(ride)).toMatchObject({ title: 'Race', completionStatus: 'PENDING' })
  })

  it.each(names)('%s runs when only the steps were generated meanwhile', async (name) => {
    const approval = await approve(name)
    await change(ride, { structureRevision: 1, tss: 50, durationSec: 3500 })

    expect(await refuseChangedTarget(userId, approval)).toBeNull()
    expect(await call(name, approval.args, context(approval))).toMatchObject({ success: true })
  })

  it.each(names)('%s does not run for a session that was completed meanwhile', async (name) => {
    const approval = await approve(name)
    await change(ride, { completed: true, completedManually: true, completionStatus: 'COMPLETED' })

    const result = await call(name, approval.args, context(approval))
    expect(result.success).toBe(false)
    expect(await read(ride)).toMatchObject({ completed: true, completionStatus: 'COMPLETED' })
  })

  describe('of a session with an event', () => {
    const connect = () =>
      prisma.integration.create({
        data: { userId, provider: 'intervals', accessToken: 'test', settings: {} }
      })
    const queued = () => prisma.syncQueue.findMany({ where: { userId } })
    beforeEach(() => {
      vi.mocked(deleteIntervalsPlannedWorkout).mockReset()
    })

    it.each([
      ['published', 'COACH_WATTS'],
      ['imported', 'USER']
    ])('leaves a moved %s session and its event', async (_case, managedBy) => {
      await connect()
      await change(ride, { externalId: '123', managedBy })
      const approval = await approve('delete_planned_workout')
      const remove = plannedWorkoutRepository.delete
      vi.spyOn(plannedWorkoutRepository, 'delete').mockImplementation(async (...args) => {
        await change(ride, { date: day('2027-03-04') })
        return remove.apply(plannedWorkoutRepository, args)
      })

      const result = await call('delete_planned_workout', approval.args, context(approval))

      expect(result.success).toBe(false)
      expect(await read(ride)).toMatchObject({ date: day('2027-03-04') })
      expect(deleteIntervalsPlannedWorkout).not.toHaveBeenCalled()
      expect(await queued()).toEqual([])
    })

    it('removes both, and tries a failed removal again later', async () => {
      await connect()
      await change(ride, { externalId: '123', managedBy: 'COACH_WATTS' })
      await change(run, { externalId: '124', managedBy: 'COACH_WATTS' })
      const approval = await approve('delete_planned_workout')

      const done = await call('delete_planned_workout', approval.args, context(approval))
      expect(done).toMatchObject({ success: true })
      expect(done).not.toHaveProperty('removal_pending')
      expect(await read(ride)).toBeNull()
      expect(deleteIntervalsPlannedWorkout).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        '123'
      )
      expect(await queued()).toMatchObject([{ operation: 'DELETE', status: 'COMPLETED' }])

      vi.mocked(deleteIntervalsPlannedWorkout).mockRejectedValue(new Error('offline'))
      expect(
        await call('delete_planned_workout', { workout_id: run }, { refuseIfChanged: () => null })
      ).toMatchObject({ success: true, removal_pending: true })
      expect(await read(run)).toBeNull()
      expect(await queued()).toContainEqual(
        expect.objectContaining({ entityId: run, operation: 'DELETE', status: 'PENDING' })
      )
    })

    it('waits for the next connection without one', async () => {
      await change(ride, { externalId: '123', managedBy: 'COACH_WATTS' })
      const approval = await approve('delete_planned_workout')
      await call('delete_planned_workout', approval.args, context(approval))
      expect(await queued()).toMatchObject([
        { operation: 'DELETE', status: 'PENDING', error: NO_INTEGRATION_ERROR }
      ])
    })

    it('hides an imported event', async () => {
      await connect()
      await change(ride, { externalId: '123', managedBy: 'USER' })
      const approval = await approve('delete_planned_workout')
      expect(await call('delete_planned_workout', approval.args, context(approval))).toMatchObject({
        success: true,
        stays_in_intervals: true
      })
      expect(await queued()).toMatchObject([{ operation: 'HIDE', payload: { externalId: '123' } }])
    })
  })

  it('checks the session again together with the delete', async () => {
    const approval = await approve('delete_planned_workout')
    const remove = plannedWorkoutRepository.delete
    vi.spyOn(plannedWorkoutRepository, 'delete').mockImplementation(async (...args) => {
      await change(ride, { date: day('2027-03-07') })
      return remove.apply(plannedWorkoutRepository, args)
    })

    const result = await call('delete_planned_workout', approval.args, context(approval))

    expect(result.success).toBe(false)
    expect(await read(ride)).not.toBeNull()
  })
})

it('keeps a load the athlete gave, and then changed, when the first steps are generated', async () => {
  const { workout_id } = await call('create_planned_workout', {
    date: '2027-03-09',
    title: 'Easy ride',
    type: 'Ride',
    duration_minutes: 60,
    tss: 40,
    is_tss_from_user: true,
    generate_structure: false
  })
  await call('update_planned_workout', { workout_id, tss: 45 })

  await writeCanonicalPlannedWorkoutStructure({
    plannedWorkoutId: workout_id,
    source: 'AI_GENERATION',
    structure: {
      steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.8, units: '%' } }]
    },
    refs: { ftp: 250, lthr: 0, maxHr: 0, thresholdPace: 0 }
  } as any)

  expect(await read(workout_id)).toMatchObject({
    tss: 45,
    structuredWorkout: { isLoadHandSet: true }
  })
})

it('stretches steps that a generation saves while the duration is edited', async () => {
  const update = plannedWorkoutRepository.update
  vi.spyOn(plannedWorkoutRepository, 'update').mockImplementationOnce(async (...args) => {
    await change(ride, {
      structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 3600, power: 0.7 }] },
      structureRevision: 1,
      structureHash: 'generated'
    })
    return (update as any).apply(plannedWorkoutRepository, args)
  })

  const result = await call('update_planned_workout', { workout_id: ride, duration_minutes: 30 })

  expect(result.success).toBe(true)
  const saved: any = await read(ride)
  expect(saved.durationSec).toBe(1800)
  expect(saved.structuredWorkout.steps[0].durationSeconds).toBe(1800)
})

it('does both of two adjustments that start at the same time', async () => {
  const ask = (args: object) => call('adjust_planned_workout', { workout_id: ride, ...args })
  const results = await Promise.all([
    ask({ instructions: 'Easier intervals', intensity: 'easy' }),
    ask({ instructions: 'Only 45 minutes', duration_minutes: 45 })
  ])
  expect(results).toMatchObject([{ success: true }, { success: true }])

  const active = await prisma.workoutStructureGenerationRun.findMany({
    where: { plannedWorkoutId: ride, status: 'PENDING' }
  })
  expect(active).toHaveLength(1)
  const { adjustments } = active[0]!.requestSnapshot as any
  expect(adjustments).toMatchObject({ intensity: 'easy', durationMinutes: 45 })
  expect(adjustments.feedback).toContain('Easier intervals')
  expect(adjustments.feedback).toContain('Only 45 minutes')
  expect(vi.mocked(dispatchTask)).toHaveBeenCalledWith(
    'adjust-structured-workout',
    expect.objectContaining({ generationRunId: active[0]!.id, adjustments }),
    expect.anything()
  )
})

it('queues no steps when a session becomes a rest day', async () => {
  const result = await call('update_planned_workout', {
    workout_id: ride,
    type: 'Rest',
    generate_structure: true
  })
  expect(result).toMatchObject({ success: true })
  expect(result).not.toHaveProperty('run_id')
  expect(await read(ride)).toMatchObject({ type: 'Rest', durationSec: 0 })
  expect(await call('generate_planned_workout_structure', { workout_id: ride })).toMatchObject({
    success: false
  })
  expect(await prisma.workoutStructureGenerationRun.count({ where: { userId } })).toBe(0)
})

describe('while an adjustment is running', () => {
  const runs = () =>
    prisma.workoutStructureGenerationRun.findMany({
      where: { plannedWorkoutId: ride },
      orderBy: { createdAt: 'asc' }
    })
  beforeEach(async () => {
    await call('adjust_planned_workout', {
      workout_id: ride,
      instructions: 'Shorter rests',
      intensity: 'hard'
    })
  })

  it.each([
    ['update_planned_workout', { duration_minutes: 45 }],
    ['update_planned_workout', { type: 'Run' }],
    ['update_planned_workout', { generate_structure: true }],
    ['generate_planned_workout_structure', {}]
  ])('%s %j is refused instead of cancelling it', async (name, args) => {
    const result = await call(name, { workout_id: ride, ...args })

    expect(result).toMatchObject({ success: false, error: expect.stringContaining('adjustment') })
    expect(await runs()).toMatchObject([{ mode: 'adjust', status: 'PENDING' }])
    expect(await read(ride)).toMatchObject({ durationSec: 3600, type: 'Ride' })
  })

  it('saves a change that does not touch the steps', async () => {
    const args = { workout_id: ride, title: 'Hills', duration_minutes: 60 }
    expect(await call('update_planned_workout', args)).toMatchObject({ success: true })
    expect(await runs()).toMatchObject([{ status: 'PENDING' }])
  })

  it('takes its request into the next adjustment', async () => {
    const result = await call('adjust_planned_workout', {
      workout_id: ride,
      instructions: 'Make it 45 minutes',
      duration_minutes: 45
    })

    expect(result.message).toContain('earlier request')
    const [first, second] = await runs()
    expect(first!.status).toBe('SUPERSEDED')
    expect(second!.requestSnapshot).toMatchObject({
      adjustments: {
        feedback: expect.stringMatching(/^Make it 45 minutes[^]*Shorter rests$/),
        durationMinutes: 45,
        intensity: 'hard'
      }
    })
  })

  it.each([
    ['repeats a request that is not in the steps yet', -1000, true],
    ['does not repeat a request whose steps are saved', 1000, false]
  ])('%s', async (_name, savedAfterStart, isRepeated) => {
    const [first] = await runs()
    const startedAt = new Date()
    await prisma.workoutStructureGenerationRun.update({
      where: { id: first!.id },
      data: { status: 'RUNNING', startedAt }
    })
    await prisma.plannedWorkout.update({
      where: { id: ride },
      data: {
        lastStructureEditSource: 'AI',
        lastStructureEditedAt: new Date(startedAt.getTime() + savedAfterStart)
      }
    })

    await call('adjust_planned_workout', { workout_id: ride, instructions: 'Longer warm-up' })

    const { adjustments } = (await runs()).at(-1)!.requestSnapshot as any
    expect(adjustments.feedback).toContain('Longer warm-up')
    expect(adjustments.feedback.includes('Shorter rests')).toBe(isRepeated)
  })
})

describe('swap_planned_workouts', () => {
  const seen = {
    workout_id: ride,
    current_date: '2027-03-02',
    current_time_of_day: '08:00',
    other_workout_id: run,
    other_current_date: '2027-03-04',
    other_current_time_of_day: ''
  }

  it('moves both, each with its own start time', async () => {
    expect(await call('swap_planned_workouts', seen)).toMatchObject({
      success: true,
      workouts: [
        { workout_id: ride, previous_date: '2027-03-02', new_date: '2027-03-04' },
        { workout_id: run, previous_date: '2027-03-04', new_date: '2027-03-02' }
      ]
    })
    expect(await read(ride)).toMatchObject({ date: day('2027-03-04'), startTime: '08:00' })
    expect(await read(run)).toMatchObject({ date: day('2027-03-02'), startTime: null })
  })

  it.each([
    ['moved', { date: day('2027-03-05') }],
    ['given another start time', { startTime: '18:00' }],
    ['completed', { completed: true, completionStatus: 'COMPLETED' }]
  ])('moves neither when the other one was %s', async (_case, values) => {
    const other = await change(run, values)

    expect(await call('swap_planned_workouts', seen)).toMatchObject({ success: false })
    expect(await read(ride)).toMatchObject({ date: day('2027-03-02') })
    expect(await read(run)).toMatchObject({ date: other.date })
  })

  it('refuses two workouts of the same day', async () => {
    await change(run, { date: day('2027-03-02') })
    const args = { ...seen, other_current_date: '2027-03-02' }
    expect(await call('swap_planned_workouts', args)).toMatchObject({ success: false })
  })
})

describe('skip_planned_workout', () => {
  it('keeps the workout on the calendar as skipped', async () => {
    expect(await call('skip_planned_workout', { workout_id: ride })).toMatchObject({
      success: true,
      date: '2027-03-02'
    })
    expect(await read(ride)).toMatchObject({ completionStatus: 'SKIPPED' })
  })

  it('refuses a workout with a recording', async () => {
    await prisma.workout.create({
      data: {
        userId,
        externalId: 'recorded',
        source: 'manual',
        title: 'Ride',
        type: 'Ride',
        date: day('2027-03-02'),
        durationSec: 3600,
        plannedWorkoutId: ride
      }
    })
    expect(await call('skip_planned_workout', { workout_id: ride })).toMatchObject({
      success: false,
      error: expect.stringContaining('linked activity')
    })
    expect(await read(ride)).toMatchObject({ completionStatus: 'PENDING' })
  })

  it('keeps the completion of a workout that was marked as done by hand', async () => {
    const done = { completed: true, completedManually: true, completionStatus: 'COMPLETED' }
    await change(ride, done)
    expect(await call('skip_planned_workout', { workout_id: ride })).toMatchObject({
      success: false,
      error: expect.stringContaining('marked as done')
    })
    expect(await read(ride)).toMatchObject(done)
  })
})

it('publishes a skipped workout again that a single update moves', async () => {
  await change(ride, { completionStatus: 'SKIPPED' })
  await prisma.integration.create({
    data: {
      userId,
      provider: 'intervals',
      accessToken: 'test',
      settings: { importPlannedWorkouts: false }
    }
  })
  await prisma.syncQueue.create({
    data: {
      userId,
      entityType: 'planned_workout',
      entityId: ride,
      operation: 'UPDATE',
      payload: {},
      attempts: 5
    }
  })

  const result = await call('update_planned_workout', {
    workout_id: ride,
    date: '2027-03-05',
    current_date: '2027-03-02',
    current_time_of_day: '08:00'
  })

  expect(result.success).toBe(true)
  expect(await read(ride)).toMatchObject({ completionStatus: 'PENDING' })
  expect(await prisma.syncQueue.findFirst({ where: { userId } })).toMatchObject({ attempts: 0 })
})
