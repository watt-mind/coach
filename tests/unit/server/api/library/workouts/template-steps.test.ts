import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'template-1')
vi.stubGlobal('getQuery', () => ({}))

const h = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn(), create: vi.fn() }))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    workoutTemplate: { findFirst: h.findFirst, update: h.update, create: h.create },
    user: { findUnique: async () => ({ ftp: 250, lthr: 160 }) }
  }
}))
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async (_userId: string, type: string) =>
      type === 'Walk'
        ? undefined
        : {
            thresholdPace: type === 'Swim' ? 1.25 : 4,
            paceZones: [{ name: 'Z1', min: 0, max: 3 }]
          }
  }
}))

const patch = (await import('../../../../../../server/api/library/workouts/[id].patch'))
  .default as any
const create = (await import('../../../../../../server/api/library/workouts/index.post'))
  .default as any
const read = (await import('../../../../../../server/api/library/workouts/[id].get')).default as any
const { canonicalizeForProvider } =
  await import('../../../../../../server/utils/canonical-workout-serializer')

const step = (pace: unknown) => ({
  type: 'Active',
  name: 'Steady',
  durationSeconds: 600,
  pace,
  primaryTarget: 'pace'
})
const relative = step({ value: 0.7, units: 'Pace' })
const unresolved = step({ metric: 'pace', kind: 'freeform', unresolved: true })

const template = (structuredWorkout: unknown = { steps: [] }) => ({
  id: 'template-1',
  userId: 'user-1',
  type: 'Run',
  structuredWorkout
})
/** A structure as the editor sends it back: the stored canonical fields and the new steps. */
const edited = (steps: unknown[]) => ({
  schemaVersion: 1,
  source: 'TEMPLATE',
  targetUnits: { pace: 'm/s', duration: 'seconds', distance: 'meters' },
  zoneProfileSnapshot: { pace: { unit: 'm/s', ranges: [] } },
  description: 'My run',
  steps
})

describe('steps of a library template', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.findFirst.mockResolvedValue(template())
    h.update.mockResolvedValue({ id: 'template-1', userId: 'user-1' })
    h.create.mockResolvedValue({ id: 'template-2', userId: 'user-1' })
  })

  it('belong to the sport of the type when a client sends no sport', async () => {
    await create({ body: { title: 'Easy', type: 'Run' } })
    expect(h.create.mock.lastCall![0].data.sport).toBe('Running')
  })

  it('come with the thresholds and zones of the sport to the editor', async () => {
    expect((await read({})).sportSettings).toMatchObject({
      thresholdPace: 4,
      paceZones: [{ name: 'Z1', min: 0, max: 3 }]
    })

    h.findFirst.mockResolvedValue(
      template({ zoneProfileSnapshot: { pace: { thresholdMps: 5, ranges: [] } } })
    )
    expect((await read({})).sportSettings).toMatchObject({ thresholdPace: 5 })
  })

  it.each([
    ['edited', patch, () => h.update],
    ['new', create, () => h.create]
  ])('resolve a relative pace in an %s template', async (_name, handler, write) => {
    await handler({
      body: {
        title: 'Run',
        type: 'Run',
        structuredWorkout: handler === patch ? edited([relative]) : { steps: [relative] }
      }
    })

    const { structuredWorkout } = write().mock.calls[0]![0].data
    const { min, max } = structuredWorkout.steps[0].pace.rangeMps
    expect((min + max) / 2).toBeCloseTo(2.8)
    expect(structuredWorkout.zoneProfileSnapshot.pace.thresholdMps).toBe(4)
  })

  it.each([
    [0, 0, true],
    [undefined, 40, undefined]
  ])('of a new gym session with a load of %s get %s', async (tss, load, isLoadHandSet) => {
    const structuredWorkout = { exercises: [{ name: 'Squat', sets: 3, reps: '5' }] }
    const body = { title: 'Gym', type: 'WeightTraining', durationSec: 3600, structuredWorkout, tss }
    await create({ body })

    const { data } = h.create.mock.calls[0]![0]
    expect(data.tss).toBe(load)
    expect(data.structuredWorkout.isLoadHandSet).toBe(isLoadHandSet)
  })

  it.each([
    ['edited', patch],
    ['new', create]
  ])('are refused with an unresolved target in an %s template', async (_name, handler) => {
    await expect(
      handler({
        body: {
          title: 'Run',
          type: 'Run',
          structuredWorkout: handler === patch ? edited([unresolved]) : { steps: [unresolved] }
        }
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringMatching(/^Step 1 "Steady" has a pace that cannot be calculated/)
    })
    expect(h.update).not.toHaveBeenCalled()
    expect(h.create).not.toHaveBeenCalled()
  })

  it('stay as they are, also imperfect, when only the title changes', async () => {
    const stored = edited([{ ...step({ value: 5 }), name: 'Old' }, unresolved])
    h.findFirst.mockResolvedValue(template(stored))
    // A chart on the page adds ids to the steps that it draws.
    const drawn = { ...stored, steps: stored.steps.map((s: any, i) => ({ ...s, uid: `${i}` })) }

    await patch({ body: { title: 'New title', durationSec: 1200, structuredWorkout: drawn } })

    const { title, structuredWorkout } = h.update.mock.calls[0]![0].data
    expect(title).toBe('New title')
    expect(structuredWorkout.steps).toMatchObject(stored.steps)
  })

  it('stay as they are in a copy of a saved workout', async () => {
    await create({
      body: { title: 'Copy', type: 'Run', structuredWorkout: edited([relative, unresolved]) }
    })
    const { structuredWorkout } = h.create.mock.calls[0]![0].data
    expect(structuredWorkout.steps[1].pace.unresolved).toBe(true)
  })

  it('name the old step that stops an edit of another one', async () => {
    const set = { type: 'Active', name: 'Set', reps: 2, steps: [relative, unresolved] }
    h.findFirst.mockResolvedValue(template(edited([relative, set])))
    await expect(
      patch({ body: { structuredWorkout: edited([{ ...relative, name: 'New' }, set]) } })
    ).rejects.toMatchObject({ message: expect.stringContaining('Step 2.2 "Steady"') })
  })

  it('name the step with an impossible pace', async () => {
    await expect(
      patch({ body: { structuredWorkout: edited([relative, step({ value: 20, units: 'm/s' })]) } })
    ).rejects.toMatchObject({ message: expect.stringContaining('Step 2 "Steady" has a length') })
  })

  it('accept the pace of a slow swim', async () => {
    h.findFirst.mockResolvedValue({ ...template(), type: 'Swim' })
    await patch({ body: { structuredWorkout: edited([step({ value: 0.7, units: 'm/s' })]) } })
    expect(h.update).toHaveBeenCalled()
  })

  it('of a swim take as long as the threshold pace says', async () => {
    h.findFirst.mockResolvedValue({ ...template(), type: 'Swim' })
    await patch({
      body: { structuredWorkout: edited([{ type: 'Active', name: 'Easy', distance: 750 }]) }
    })
    // 750 m at 75% of 1.25 m/s
    expect(h.update.mock.calls[0]![0].data.durationSec).toBe(800)
  })

  it('can be saved for a sport without settings', async () => {
    h.findFirst.mockResolvedValue({ ...template(), type: 'Walk' })
    const walk = { type: 'Active', name: 'Walk', durationSeconds: 900, rpe: 3 }
    await patch({ body: { structuredWorkout: edited([walk]) } })
    expect(h.update).toHaveBeenCalled()
  })

  it('are not exported with an unresolved target', () => {
    expect(() => canonicalizeForProvider(edited([unresolved]))).toThrow('unresolved targets')
  })
})

it('keeps a load of 0 entered for a new template with intervals', async () => {
  h.create.mockClear()
  h.create.mockResolvedValue({ id: 'template-2', userId: 'user-1' })
  const power = { value: 0.8, units: '%' }
  const steps = [{ type: 'Active', name: 'Steady', durationSeconds: 3600, power }]
  await create({ body: { title: 'Zero', type: 'Ride', tss: 0, structuredWorkout: { steps } } })
  expect(h.create.mock.calls[0]![0].data).toMatchObject({
    tss: 0,
    structuredWorkout: { isLoadHandSet: true }
  })
})

it('refuses to overwrite a template moved by another tab', async () => {
  h.findFirst.mockResolvedValue(template())
  h.update.mockImplementationOnce(async ({ where }) => {
    if (where.updatedAt?.getTime() === 0)
      throw Object.assign(new Error('changed'), { code: 'P2025' })
    return template()
  })
  await expect(
    patch({
      body: { title: 'Renamed', folderId: null, expectedUpdatedAt: new Date(0).toISOString() }
    })
  ).rejects.toMatchObject({ statusCode: 409 })
})

it('keeps the intervals of a new ride template sent with an empty exercise list', async () => {
  h.create.mockResolvedValue({ id: 'template-2', userId: 'user-1' })
  h.create.mockClear()
  const interval = { type: 'Active', durationSeconds: 600, power: { value: 0.8, units: '%' } }

  await create({
    body: { title: 'Ride', type: 'Ride', structuredWorkout: { steps: [interval], exercises: [] } }
  })

  const { structuredWorkout } = h.create.mock.calls[0]![0].data
  expect(structuredWorkout.blocks).toBeUndefined()
  expect(structuredWorkout.steps[0].power).toMatchObject({ value: 0.8 })
})
