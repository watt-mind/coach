import { it, expect, vi } from 'vitest'
import { libraryTools } from '../../../../../server/utils/ai-tools/library'
const { create, findMany } = vi.hoisted(() => ({
  create: vi.fn(async ({ data }) => ({ ...data, id: 'template' })),
  findMany: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workoutTemplate: { create, findMany } }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => ({ ftp: 250, thresholdPace: 4 }) }
}))
const tools = libraryTools('runner', {} as any)
const ride = {
  title: 'Tempo',
  type: 'Ride',
  sport: 'Cycling',
  durationSec: 3600,
  structuredWorkout: {
    steps: [
      { type: 'Active', name: 'Steady', durationSeconds: 3600, power: { value: 0.8, units: '%' } }
    ]
  }
}
it('saves a named ride and returns the stored template ID', async () => {
  expect(await tools.save_to_workout_library.execute({ ...ride, tss: 64 })).toMatchObject({
    success: true,
    templateId: 'template'
  })
  expect(create.mock.calls.at(-1)![0].data).toMatchObject({
    title: 'Tempo',
    durationSec: 3600,
    tss: 64
  })
})

it('signals more library matches only when another template exists', async () => {
  for (const size of [10, 11]) {
    const rows = Array.from({ length: size }, (_, i) => ({
      id: String(i),
      userId: 'runner',
      title: 'Tempo'
    }))
    findMany.mockImplementationOnce(async ({ take }) => rows.slice(0, take))
    const result = await tools.search_workout_library.execute({ query: 'Tempo' })
    expect(result.templates).toHaveLength(10)
    expect(result).toMatchObject({ has_more: size > 10 })
  }
})
