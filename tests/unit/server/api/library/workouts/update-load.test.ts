import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'template-1')

const h = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn() }))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: { workoutTemplate: { findFirst: h.findFirst, update: h.update } }
}))
vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async (_id: string, type: string) => ({ ftp: type === 'Run' ? 200 : 250 })
  }
}))

const handler = (await import('../../../../../../server/api/library/workouts/[id].patch'))
  .default as any

const ride = (durationSeconds: number, value = 0.8) => ({
  steps: [{ type: 'Active', name: 'Steady', durationSeconds, power: { value, units: '%' } }]
})

/** Saves an hour at 80% FTP, which comes to 64 TSS, and returns what was written. */
async function save(stored: number | null, body: Record<string, unknown>, workIntensity = 0.8) {
  h.findFirst.mockResolvedValue({
    id: 'template-1',
    userId: 'user-1',
    type: 'Ride',
    tss: stored,
    workIntensity,
    structuredWorkout: ride(3600)
  })
  await handler({ body })
  return h.update.mock.calls[0]![0].data
}

describe('the load of a library session after an edit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.update.mockResolvedValue({ id: 'template-1', userId: 'user-1' })
  })

  it('follows the steps when it was calculated, also when the editor sends it back', async () => {
    const written = await save(64, { structuredWorkout: ride(1800), tss: 64, workIntensity: 0.8 })
    expect(written).toMatchObject({ tss: 32, workIntensity: 0.8, durationSec: 1800 })
  })

  it('is filled in for a template that has none, also when only its title changes', async () => {
    const written = await save(null, { title: 'Renamed', structuredWorkout: ride(3600) })
    expect(written.tss).toBe(64)
  })

  it('uses the new sport thresholds on a type-only edit without rewriting the steps', async () => {
    h.findFirst.mockResolvedValue({
      id: 'template-1',
      userId: 'user-1',
      type: 'Ride',
      tss: 64,
      workIntensity: 0.8,
      structuredWorkout: {
        steps: [
          {
            type: 'Active',
            name: 'Steady',
            durationSeconds: 3600,
            power: { value: 200, units: 'w' }
          }
        ]
      }
    })
    await handler({ body: { type: 'Run' } })
    expect(h.update.mock.calls[0]![0].data).toMatchObject({
      tss: 100,
      workIntensity: 1,
      structuredWorkout: undefined
    })
  })

  it('keeps the intervals of a ride that still carries exercises of a gym session', async () => {
    const written = await save(64, {
      structuredWorkout: {
        ...ride(1800),
        blocks: [{ title: 'Main', steps: [{ name: 'Squat', setRows: [{ value: '5' }] }] }],
        exercises: [{ name: 'Squat' }]
      }
    })
    expect(written.structuredWorkout.steps).toHaveLength(1)
    expect(written.structuredWorkout.blocks).toBeUndefined()
    expect(written.structuredWorkout.exercises).toBeUndefined()
  })

  it('stays when it was entered by hand', async () => {
    const written = await save(90, { structuredWorkout: ride(1800), tss: 90 })
    expect(written.tss).toBe(90)
  })

  it('keeps the intensity of the steps next to a load entered by hand', async () => {
    const harder = ride(3600)
    harder.steps[0]!.power.value = 0.9
    const first = await save(95, { structuredWorkout: harder, tss: 95, workIntensity: 0.8 })
    expect(first).toMatchObject({ tss: 95, workIntensity: 0.9 })
  })

  it('is the one sent with the new steps', async () => {
    const written = await save(64, { structuredWorkout: ride(1800), tss: 70 })
    expect(written.tss).toBe(70)
  })

  it('follows the steps when it stems from the steps before an earlier edit', async () => {
    // 90 minutes at 90% FTP came to 122 TSS; the stored steps have been an hour at 80% since.
    const written = await save(
      122,
      { structuredWorkout: ride(1800), tss: 122, workIntensity: 0.9 },
      0.9
    )
    expect(written).toMatchObject({ tss: 32, workIntensity: 0.8 })
  })

  it('goes by the session length for a strength routine without exercises yet', async () => {
    const routine = { exercises: [] }
    const written = await save(null, { structuredWorkout: routine, durationSec: 3600, type: 'Gym' })
    expect(written.tss).toBeGreaterThan(0)
  })

  it('is calculated from the exercises again when it was emptied', async () => {
    const exercises = [{ name: 'Squat', sets: 3, reps: 10 }]
    const kept = await save(90, { structuredWorkout: { exercises } })
    expect(kept.tss).toBe(90)
    h.update.mockClear()
    const emptied = await save(90, { structuredWorkout: { exercises }, tss: null })
    expect(emptied.tss).toBeGreaterThan(0)
    expect(emptied.tss).not.toBe(90)
  })

  it('does not count a distance as repetitions', async () => {
    const blocks = [
      {
        type: 'single_exercise',
        title: 'Carry',
        steps: [
          {
            name: 'Carry',
            prescriptionMode: 'distance_meters',
            setRows: [{ index: 1, value: '400' }]
          }
        ]
      }
    ]
    const emptied = await save(90, { structuredWorkout: { blocks }, tss: null })
    expect(emptied).toMatchObject({ tss: 4, durationSec: 357 })
  })

  it('stays next to the new intensity when other steps come to the same load', async () => {
    const written = await save(90, { structuredWorkout: ride(2400, 0.98) })
    expect(written).toMatchObject({ tss: 90, workIntensity: 0.98 })
  })

  it('stays through every later edit once it was entered by hand', async () => {
    let stored: any = {
      id: 'template-1',
      userId: 'user-1',
      type: 'Ride',
      tss: 64,
      workIntensity: 0.8,
      structuredWorkout: ride(3600)
    }
    const edit = async (body: Record<string, unknown>) => {
      h.findFirst.mockResolvedValue(stored)
      h.update.mockClear()
      await handler({ body })
      const written = Object.entries(h.update.mock.calls[0]![0].data)
      stored = {
        ...stored,
        ...Object.fromEntries(written.filter(([, value]) => value !== undefined))
      }
      return stored.tss
    }

    expect(await edit({ tss: 90 })).toBe(90)
    // An hour at 95% comes to 90 TSS itself, so the numbers no longer tell who chose it.
    expect(await edit({ structuredWorkout: ride(3600, 0.95) })).toBe(90)
    expect(await edit({ structuredWorkout: ride(1800) })).toBe(90)
    expect(await edit({ title: 'Renamed' })).toBe(90)
    // An emptied load is calculated again, and so is the next one.
    expect(await edit({ structuredWorkout: ride(3600), tss: null })).not.toBe(90)
    expect(await edit({ structuredWorkout: ride(1800) })).toBe(32)
  })

  it('follows the length of a strength session', async () => {
    const strength = { exercises: [{ name: 'Squat', sets: 2, reps: 10 }] }
    const saveStrength = async (tss: number, body: object) => {
      h.update.mockClear()
      h.findFirst.mockResolvedValue({
        id: 'template-1',
        userId: 'user-1',
        type: 'WeightTraining',
        tss,
        workIntensity: 0.63,
        durationSec: 2700,
        structuredWorkout: strength
      })
      await handler({ body })
      return h.update.mock.calls[0]![0].data
    }
    expect((await saveStrength(30, { durationSec: 3600 })).tss).toBe(40)
    expect(
      (await saveStrength(30, { durationSec: 3600, tss: 30, structuredWorkout: strength })).tss
    ).toBe(40)
    expect((await saveStrength(55, { durationSec: 3600 })).tss).toBe(55)
  })

  it('is left alone when the steps come to the same load', async () => {
    const written = await save(64, { title: 'Renamed', structuredWorkout: ride(3600) })
    expect(written.tss).toBeUndefined()
  })
})

describe('a load of zero', () => {
  const blocks = [
    { type: 'single_exercise', steps: [{ name: 'Squat', setRows: [{ value: '5' }] }] }
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    h.update.mockResolvedValue({ id: 'template-1', userId: 'user-1' })
  })

  it.each([40, 0])('stays zero when it was entered (stored %i)', async (stored) => {
    const written = await save(stored, {
      structuredWorkout: { blocks, exercises: [] },
      durationSec: 3600,
      tss: 0
    })
    expect(written.tss).toBe(0)
    expect(written.structuredWorkout.isLoadHandSet).toBe(true)
  })
})
