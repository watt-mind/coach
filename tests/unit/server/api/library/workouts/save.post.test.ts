import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)

const h = vi.hoisted(() => ({ findTemplate: vi.fn(), findUnique: vi.fn(), create: vi.fn() }))

vi.mock('../../../../../../server/utils/db', () => {
  const prisma: any = {
    workout: { findUnique: h.findUnique },
    workoutTemplate: { findUnique: h.findTemplate, create: h.create }
  }
  prisma.$transaction = (run: any) => run(prisma)
  return { prisma }
})
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))

const handler = (await import('../../../../../../server/api/library/workouts/save.post'))
  .default as any

const completed = { type: 'VirtualRide', durationSec: 1800, tss: 30, intensity: 0.78 }
const steps = [{ type: 'Active', durationSeconds: 3600, power: { value: 0.8, units: '%' } }]

async function save(plannedWorkout: unknown) {
  h.findUnique.mockResolvedValue({ ...completed, plannedWorkout })
  await handler({ body: { workoutId: 'w1', title: 'Steady' } })
  return h.create.mock.lastCall![0].data
}

describe('saving a completed workout to the library', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.create.mockResolvedValue({ id: 't1', userId: 'user-1' })
  })

  it('returns the original template when a client repeats a save', async () => {
    const creationId = '6c444d14-61c8-41fc-b677-340c3e744220'
    const body = { workoutId: 'w1', title: 'Steady', creationId }
    h.findUnique.mockResolvedValue(completed)
    h.findTemplate
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: creationId, userId: 'user-1' })
    h.create.mockImplementationOnce(({ data }) => data)
    expect((await handler({ body })).templateId).toBe(creationId)
    expect((await handler({ body })).templateId).toBe(creationId)
    expect(h.create).toHaveBeenCalledTimes(1)
  })

  it('takes the numbers of the plan with its steps', async () => {
    const planned = { type: 'Ride', durationSec: 3600, tss: 64, workIntensity: 0.8 }
    expect(await save({ ...planned, structuredWorkout: { steps } })).toMatchObject({
      ...planned,
      structuredWorkout: { steps }
    })
  })

  it.each([
    [65, true],
    [0, true],
    [null, undefined]
  ])('keeps a chosen load of %s marked (CW-1618)', async (tss, mark) => {
    const structuredWorkout = { steps, isLoadHandSet: true }
    const data = await save({ type: 'Ride', durationSec: 3600, tss, structuredWorkout })
    expect(data.structuredWorkout.isLoadHandSet).toBe(mark)
  })

  it.each([null, { type: 'Ride', durationSec: 3600, tss: 64, structuredWorkout: null }])(
    'takes the numbers of the activity when there are no planned steps (%j)',
    async (planned) => {
      expect(await save(planned)).toMatchObject({ type: 'VirtualRide', durationSec: 1800, tss: 30 })
    }
  )

  it.each([
    ['VirtualRide', 'Cycling'],
    ['TrailRun', 'Running'],
    ['Swim', 'Swimming'],
    ['WeightTraining', 'Strength'],
    [null, 'Cycling']
  ])('names the sport of a %s', async (type, sport) => {
    h.findUnique.mockResolvedValue({ ...completed, type, plannedWorkout: null })
    await handler({ body: { workoutId: 'w1', title: 'Steady' } })
    expect(h.create.mock.lastCall![0].data.sport).toBe(sport)
  })
})
