import { it, expect, vi } from 'vitest'
import { UserUniverseImporter } from '../../../../server/utils/data-management/importer'
vi.mock('../../../../server/utils/chat-files', () => ({ hasPrivateChatFiles: () => false }))
function fixture() {
  const rows: Record<string, any[]> = {}
  const tx = new Proxy(
    {},
    {
      get: (_, model: string) => ({
        findUnique: () => rows[model]?.[0],
        delete: () => {
          for (const t of Object.keys(rows)) rows[t] = []
        },
        create: ({ data }: any) => {
          ;(rows[model] ??= []).push({ ...data })
          return data
        },
        createMany: ({ data }: any) => {
          ;(rows[model] ??= []).push(...data.map((d: any) => ({ ...d })))
        },
        update: ({ where, data }: any) =>
          Object.assign(
            rows[model]!.find((r) => r.id === where.id),
            data
          )
      })
    }
  )
  return { rows, importer: new UserUniverseImporter({ $transaction: (cb: any) => cb(tx) }) }
}
const profile = { id: 'a', email: 'a@example.invalid' }
it('restores activity and report relationships once on replacement', async () => {
  const { rows, importer } = fixture()
  const bundle = {
    profile,
    activities: {
      workoutTemplateFolders: [{ id: 'child', parentId: 'root' }, { id: 'root' }],
      workoutTemplates: [{ id: 't', folderId: 'child' }],
      calendarNotes: [{ id: 'c' }],
      workouts: [{ id: 'w' }],
      personalBests: [{ workoutId: 'w' }],
      metricHistory: [{ workoutId: 'w' }]
    },
    nutrition: { nutrition: [{ id: 'n' }] },
    ai: {
      reports: [
        {
          id: 'r',
          workouts: [{ reportId: 'r', workoutId: 'w' }],
          nutrition: [{ reportId: 'r', nutritionId: 'n' }]
        }
      ],
      memories: [{ id: 'm' }],
      scoreTrendExplanations: [{ id: 'e' }]
    }
  }
  await importer.import(bundle)
  await importer.import(bundle, { clearExisting: true })
  expect(rows).toMatchObject({
    workoutTemplateFolder: bundle.activities.workoutTemplateFolders,
    workoutTemplate: bundle.activities.workoutTemplates,
    calendarNote: bundle.activities.calendarNotes,
    metricHistory: bundle.activities.metricHistory,
    personalBest: bundle.activities.personalBests,
    reportWorkout: bundle.ai.reports[0]!.workouts,
    reportNutrition: bundle.ai.reports[0]!.nutrition,
    userMemory: bundle.ai.memories,
    scoreTrendExplanation: bundle.ai.scoreTrendExplanations
  })
  expect(rows.report).toEqual([{ id: 'r' }])
})
it.each([Buffer.from([1, 2, 255]), new Uint8Array([1, 2, 255])])(
  'restores legacy FIT bytes %j',
  async (bytes) => {
    const { rows, importer } = fixture()
    await importer.import(
      JSON.parse(
        JSON.stringify({
          profile,
          activities: { fitFiles: [{ fileData: bytes }] },
          ai: { reports: [{ id: 'r' }] }
        })
      )
    )
    expect(rows.fitFile![0].fileData).toBeInstanceOf(Uint8Array)
    expect([...rows.fitFile![0].fileData]).toEqual([1, 2, 255])
  }
)

it('restores a structured workout with its saved load, distance and publication state', async () => {
  const { rows, importer } = fixture()
  const planned = {
    id: 'p',
    type: 'Ride',
    durationSec: 3600,
    distanceMeters: 31000,
    tss: 0,
    workIntensity: 0.8,
    syncStatus: 'SYNCED',
    modifiedLocally: false,
    structuredWorkout: {
      schemaVersion: 1,
      source: 'TEMPLATE',
      targetUnits: { pace: 'm/s', duration: 'seconds', distance: 'meters' },
      zoneProfileSnapshot: {},
      isLoadHandSet: true,
      steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.8, units: '%' } }]
    }
  }
  await importer.import({ profile, activities: { plannedWorkouts: [planned] } })
  expect(rows.plannedWorkout).toEqual([planned])
})
