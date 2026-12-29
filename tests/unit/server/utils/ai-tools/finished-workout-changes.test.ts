import { beforeEach, describe, expect, it, vi } from 'vitest'

/** One finished workout and one planned session, with a hook for what happens before the lock. */
const db = vi.hoisted(() => ({
  workout: null as any,
  plan: null as any,
  others: [] as any[],
  created: [] as any[],
  beforeLock: () => {},
  beforeUpdate: () => {}
}))
const h = vi.hoisted(() => ({
  recalculate: vi.fn(),
  reopened: vi.fn(),
  linked: vi.fn(),
  unlinked: vi.fn(async () => ['w-1']),
  outdated: vi.fn(async () => true)
}))

vi.mock('../../../../../server/utils/db', () => {
  const find = async ({ where }: any) => (db.workout?.id === where.id ? { ...db.workout } : null)
  const client: any = {
    $transaction: async (run: any) => run(client),
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ timezone: 'Asia/Tokyo' }) },
    integration: { findFirst: async () => null },
    fitFile: { deleteMany: async () => {} },
    workout: {
      findFirst: find,
      findUnique: async ({ where }: any) =>
        where.id
          ? find({ where })
          : (db.created.find(
              (row) => row.externalId === where.userId_source_externalId.externalId
            ) ?? null),
      findMany: async () => db.others,
      create: async ({ data }: any) => {
        db.created.push({ ...data, id: `new-${db.created.length}` })
        return db.created.at(-1)
      },
      update: async ({ where, data }: any) => {
        db.beforeUpdate()
        if (where.notes !== undefined && where.notes !== db.workout.notes) {
          throw Object.assign(new Error('gone'), { code: 'P2025' })
        }
        return { ...Object.assign(db.workout, data) }
      },
      delete: async () => {
        const row = db.workout
        db.workout = null
        return row
      }
    },
    plannedWorkout: {
      findFirst: async ({ where }: any) => (db.plan?.id === where.id ? db.plan : null),
      findUnique: async ({ where }: any) => (db.plan?.id === where.id ? db.plan : null)
    }
  }
  return { prisma: client }
})
vi.mock('../../../../../server/utils/user-lock', () => ({
  USER_LOCK_TRANSACTION: {},
  lockUser: async () => db.beforeLock()
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: h.recalculate,
  calculateWorkoutStress: vi.fn()
}))
vi.mock('../../../../../server/utils/duplicate-promotion', () => ({
  promoteBestDuplicate: async (_tx: any, workout: any) =>
    workout.isDuplicate ? null : workout.date
}))
vi.mock('../../../../../server/utils/planned-workout-linking', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resetPlanWithoutActivities: vi.fn(),
  findVisibleWorkout: async (_tx: any, workout: any) => workout,
  linkWorkoutToPlannedWorkout: h.linked,
  unlinkFromPlan: h.unlinked,
  publishLinkEvents: vi.fn()
}))
vi.mock('../../../../../server/utils/workout-analysis-result', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  markAnalysesOutdatedByPlan: vi.fn()
}))
vi.mock('../../../../../server/utils/serializable-transaction', async () => {
  const { prisma } = await import('../../../../../server/utils/db')
  return { runSerializable: (run: any) => run(prisma) }
})
vi.mock('../../../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { removeForWorkout: async () => [], clearBackfillMarker: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { refreshFuelingPlanForWorkout: vi.fn() }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshCompletedDays: vi.fn(),
  refreshStoredFuelingPlans: vi.fn(),
  refreshReopenedPlanDay: h.reopened
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: async () => true
}))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const { planningTools } = await import('../../../../../server/utils/ai-tools/planning')
const { workoutTools } = await import('../../../../../server/utils/ai-tools/workouts')
const { isWriteRefusal } = await import('../../../../../server/utils/ai-tools/write-refusal')
const { workoutRepository } =
  await import('../../../../../server/utils/repositories/workoutRepository')
const { pinApprovalTargets, refuseChangedRecord, refuseChangedTarget } =
  await import('../../../../../server/utils/chat/approval-pins')

const TIMEZONE = 'Asia/Tokyo'
const settings = { aiRequireToolApproval: false } as any
const tools: Record<string, any> = {
  ...planningTools('user-1', TIMEZONE, settings),
  ...workoutTools('user-1', TIMEZONE, settings)
}
const run = (toolName: string, args: any, context: object = {}) =>
  tools[toolName].execute(args, { toolCallId: 'c', messages: [], context })

/**
 * Prepares an approval, lets `change` happen, and runs it. With `late`, the change comes after the
 * first check, just before the tool has the lock.
 */
async function approve(toolName: string, args: any, change: () => void, late = false) {
  const [approval] = await pinApprovalTargets('user-1', [{ toolCallId: 'c', toolName, args }])
  if (!late) change()
  const refusal = await refuseChangedTarget('user-1', approval!)
  if (refusal) return refusal
  if (late) db.beforeLock = change
  return run(toolName, args, {
    refuseIfChanged: (record: unknown) => refuseChangedRecord(approval!, record)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  db.beforeLock = () => {}
  db.beforeUpdate = () => {}
  db.others = []
  db.created = []
  db.workout = {
    id: 'w-1',
    userId: 'user-1',
    title: 'Morning Ride',
    type: 'Ride',
    // The 20th in Tokyo
    date: new Date('2026-02-19T23:30:00Z'),
    durationSec: 3600,
    isDuplicate: true,
    duplicateOf: 'w-main',
    plannedWorkoutId: null,
    notes: 'Old note',
    tags: ['easy', 'icu:race']
  }
  db.plan = {
    id: 'plan-1',
    userId: 'user-1',
    title: 'Endurance ride',
    type: 'Ride',
    date: new Date('2026-02-20'),
    startTime: null,
    completed: false,
    completionStatus: 'PENDING'
  }
  vi.spyOn(workoutRepository, 'markAnalysisOutdated').mockImplementation(h.outdated as any)
})

describe('an approved deletion of a finished workout', () => {
  const args = { workout_id: 'w-1', current_date: '2026-02-20' }

  it('runs while the workout is the same', async () => {
    await expect(approve('delete_workout', args, () => {})).resolves.toEqual({
      success: true,
      message: 'Completed workout deleted.'
    })
    expect(db.workout).toBeNull()
  })

  it('brings the training load and the reopened plan up to date', async () => {
    Object.assign(db.workout, { isDuplicate: false, duplicateOf: null, plannedWorkoutId: 'plan-1' })
    const { date } = db.workout
    await run('delete_workout', { workout_id: 'w-1' })
    expect(h.recalculate).toHaveBeenCalledWith('user-1', date)
    expect(h.reopened).toHaveBeenCalledWith('user-1', 'plan-1', date, expect.any(String))
  })

  it.each([
    ['became the main recording', { isDuplicate: false, duplicateOf: null }],
    ['is a copy of another one', { duplicateOf: 'w-other' }],
    ['was moved', { date: new Date('2026-02-20T01:00:00Z') }]
  ])('is refused when the workout %s, also just before the delete', async (_name, values) => {
    for (const late of [false, true]) {
      const result = await approve(
        'delete_workout',
        args,
        () => Object.assign(db.workout, values),
        late
      )
      expect(result).toMatchObject({ success: false })
      expect(db.workout).not.toBeNull()
      Object.assign(db.workout, {
        isDuplicate: true,
        duplicateOf: 'w-main',
        date: new Date('2026-02-19T23:30:00Z')
      })
      db.beforeLock = () => {}
    }
  })

  it('is refused for another local day than the one named', async () => {
    const result = await run('delete_workout', { ...args, current_date: '2026-02-19' })
    expect(result).toMatchObject({ error: expect.stringContaining('on 2026-02-20 now') })
    expect(isWriteRefusal(result)).toBe(true)
    expect(db.workout).not.toBeNull()
  })

  it.each([true, false])('follows the approval setting like other deletions (%s)', async (on) => {
    const own: any = planningTools('user-1', TIMEZONE, { aiRequireToolApproval: on } as any)
    for (const name of ['delete_workout', 'delete_planned_workout']) {
      await expect(own[name].needsApproval(args)).resolves.toBe(on)
    }
  })
})

describe('an approved replacement', () => {
  const note = { workout_id: 'w-1', notes: 'New note', mode: 'REPLACE' }

  it('replaces the note that was there when it was prepared', async () => {
    await expect(approve('update_workout_notes', note, () => {})).resolves.toMatchObject({
      success: true
    })
    expect(db.workout.notes).toBe('New note')
  })

  it('keeps a note written since', async () => {
    const change = () => (db.workout.notes = 'Written on the page')
    await expect(approve('update_workout_notes', note, change)).resolves.toMatchObject({
      success: false
    })
    expect(db.workout.notes).toBe('Written on the page')
  })

  it('still adds to a note written since', async () => {
    const change = () => (db.workout.notes = 'Written on the page')
    await approve('update_workout_notes', { ...note, mode: 'APPEND' }, change)
    expect(db.workout.notes).toBe('Written on the page\n\nNew note')
  })

  it('keeps a planned description written since', async () => {
    db.plan.description = 'Easy'
    const change = () => (db.plan.description = 'Hard')
    await expect(
      approve('update_workout_notes', { ...note, workout_id: 'plan-1' }, change)
    ).resolves.toMatchObject({ success: false })
  })

  it.each([{ set_local_tags: ['hard'] }, { clear_local: true }])(
    'keeps tags added since (%j)',
    async (tags) => {
      const change = () => (db.workout.tags = ['easy', 'icu:race', 'commute'])
      for (const late of [false, true]) {
        db.workout.tags = ['easy', 'icu:race']
        const args = { workout_id: 'w-1', ...tags }
        const result = await approve('update_workout_tags', args, change, late)
        expect(result).toHaveProperty('error')
        expect(db.workout.tags).toContain('commute')
        db.beforeLock = () => {}
      }
    }
  )

  it('replaces tags when only an imported one was added', async () => {
    await approve('update_workout_tags', { workout_id: 'w-1', set_local_tags: ['hard'] }, () => {
      db.workout.tags = ['easy', 'icu:race', 'icu:outdoor']
    })
    expect(db.workout.tags).toEqual(expect.arrayContaining(['hard', 'icu:race', 'icu:outdoor']))
    expect(db.workout.tags).not.toContain('easy')
  })
})

it('marks an analysis outdated that finished while the note was saved', async () => {
  db.beforeUpdate = () => (db.workout.aiAnalyzedAt = new Date())
  await run('update_workout_notes', { workout_id: 'w-1', notes: 'New', mode: 'REPLACE' })
  expect(h.outdated).toHaveBeenCalledWith('w-1', ['COMPLETED'])
})

describe('the link of a finished workout to a planned session', () => {
  const link = {
    workout_id: 'w-1',
    workout_title: 'Morning Ride',
    planned_workout_id: 'plan-1',
    planned_workout_title: 'Endurance ride'
  }
  beforeEach(() => Object.assign(db.workout, { isDuplicate: false, duplicateOf: null }))

  it('is saved like on the page', async () => {
    await expect(approve('update_workout_plan_link', link, () => {})).resolves.toMatchObject({
      success: true
    })
    expect(h.linked).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'w-1' }),
      'plan-1'
    )
  })

  it('is removed with null', async () => {
    db.workout.plannedWorkoutId = 'plan-1'
    await expect(
      approve('update_workout_plan_link', { ...link, planned_workout_id: null }, () => {})
    ).resolves.toMatchObject({ success: true })
    expect(h.unlinked).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'w-1' }),
      'plan-1'
    )
  })

  it.each([
    ['an empty ID instead of null', 'plan-1', { planned_workout_id: '' }],
    ['a workout without a link', null, {}],
    ['another session than the one it is linked to', 'plan-1', { planned_workout_title: 'Tempo' }]
  ])('is not removed for %s', async (_name, plannedWorkoutId, args) => {
    db.workout.plannedWorkoutId = plannedWorkoutId
    const unlink = { ...link, planned_workout_id: null, ...args }
    const result = await run('update_workout_plan_link', unlink)
    expect(result).toMatchObject({ success: false })
    expect(isWriteRefusal(result)).toBe(true)
    expect(h.unlinked).not.toHaveBeenCalled()
  })

  it.each([
    ['the workout got another link', () => (db.workout.plannedWorkoutId = 'plan-2')],
    ['the workout became a copy', () => (db.workout.isDuplicate = true)],
    ['the session is another one now', () => (db.plan.title = 'Intervals')]
  ])('is refused when %s', async (_name, change) => {
    await expect(approve('update_workout_plan_link', link, change, true)).resolves.toMatchObject({
      success: false
    })
    expect(h.linked).not.toHaveBeenCalled()
  })

  it.each([
    ['titles that belong to other records', { workout_title: 'Evening Run' }, {}],
    ['a hidden copy', {}, { isDuplicate: true, duplicateOf: 'w-main' }],
    ['another day', {}, { date: new Date('2026-02-10T08:00:00Z') }]
  ])('is refused for %s', async (_name, args, workout) => {
    Object.assign(db.workout, workout)
    const result = await run('update_workout_plan_link', { ...link, ...args })
    expect(result).toMatchObject({ success: false })
    expect(isWriteRefusal(result)).toBe(true)
    expect(h.linked).not.toHaveBeenCalled()
  })
})

describe('a workout logged by hand', () => {
  const entry = { title: 'Commute', date: '2026-02-20', duration_seconds: 3500, type: 'cycling' }

  it('is saved once when the turn runs again', async () => {
    const first = await run('create_manual_workout', entry, { lineageId: 'turn-1' })
    db.others = db.created
    const second = await run('create_manual_workout', entry, { lineageId: 'turn-1' })
    expect(db.created).toHaveLength(1)
    expect(second.workout.id).toBe(first.workout.id)
  })

  it('has the sport of the page and no distance of 0', async () => {
    await run('create_manual_workout', { ...entry, distance_meters: 0 })
    expect(db.created[0]).toMatchObject({ type: 'Ride', distanceMeters: null, source: 'manual' })
  })

  it('is refused next to an import of about the same length, until the athlete confirms', async () => {
    db.others = [{ ...db.workout, source: 'garmin' }]
    const result = await run('create_manual_workout', entry)
    expect(result).toMatchObject({ similar_workout: { id: 'w-1', source: 'garmin' } })
    expect(isWriteRefusal(result)).toBe(true)
    expect(db.created).toHaveLength(0)

    await run('create_manual_workout', { ...entry, allow_similar: true })
    expect(db.created).toHaveLength(1)
  })

  it.each([
    ['another sport', { type: 'Run' }],
    ['another length', { durationSec: 7200 }]
  ])('is saved next to one of %s', async (_name, values) => {
    db.others = [{ ...db.workout, ...values }]
    await expect(run('create_manual_workout', entry)).resolves.toMatchObject({ success: true })
  })
})
