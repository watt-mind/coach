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
    getForActivityType: async () => ({
      thresholdPace: 4,
      paceZones: [{ name: 'Z1', min: 0, max: 3 }]
    })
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
    ['edited', patch],
    ['new', create]
  ])('are refused with an unresolved target in an %s template', async (_name, handler) => {
    await expect(
      handler({ body: { title: 'Run', type: 'Run', structuredWorkout: edited([unresolved]) } })
    ).rejects.toMatchObject({
      statusCode: 422,
      message: 'Structure has unresolved targets. Declare target units before saving.'
    })
    expect(h.update).not.toHaveBeenCalled()
    expect(h.create).not.toHaveBeenCalled()
  })

  it('are not exported with an unresolved target', () => {
    expect(() => canonicalizeForProvider(edited([unresolved]))).toThrow('unresolved targets')
  })
})
