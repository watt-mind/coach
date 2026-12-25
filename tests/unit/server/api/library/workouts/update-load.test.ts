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
  sportSettingsRepository: { getForActivityType: async () => ({ ftp: 250 }) }
}))

const handler = (await import('../../../../../../server/api/library/workouts/[id].patch'))
  .default as any

const ride = (durationSeconds: number) => ({
  steps: [{ type: 'Active', name: 'Steady', durationSeconds, power: { value: 0.8, units: '%' } }]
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

  it('is calculated from the exercises again when it was emptied', async () => {
    const exercises = [{ name: 'Squat', sets: 3, reps: 10 }]
    const kept = await save(90, { structuredWorkout: { exercises } })
    expect(kept.tss).toBeUndefined()
    h.update.mockClear()
    const emptied = await save(90, { structuredWorkout: { exercises }, tss: null })
    expect(emptied.tss).toBeGreaterThan(0)
    expect(emptied.tss).not.toBe(90)
  })

  it('is left alone when the steps come to the same load', async () => {
    const written = await save(64, { title: 'Renamed', structuredWorkout: ride(3600) })
    expect(written.tss).toBeUndefined()
  })
})
