import { it, expect, vi } from 'vitest'
import { UserUniverseImporter } from '../../../../server/utils/data-management/importer'
vi.mock('../../../../server/utils/chat-files', () => ({ hasPrivateChatFiles: () => false }))
function fixture() {
  const rows: Record<string, any[]> = {}
  const isOwned = (row: any, where: any) =>
    where.id?.in ? where.id.in.includes(row.id) : Object.keys(where).length === 1
  const tx: any = new Proxy(
    {},
    {
      get: (_, model: string) =>
        model === '$queryRaw'
          ? async () => []
          : {
              findUnique: ({ where }: any) =>
                rows[model]?.find((r) => r.email === where.email || r.id === where.id),
              findMany: ({ where }: any) =>
                (rows[model] ?? []).filter((r) => where.id?.in?.includes(r.id)),
              deleteMany: ({ where }: any) => {
                rows[model] = (rows[model] ?? []).filter((r) => !isOwned(r, where))
                if (model === 'report')
                  Object.assign(rows, { reportWorkout: [], reportNutrition: [] })
              },
              create: ({ data }: any) => {
                ;(rows[model] ??= []).push({ ...data })
                return data
              },
              createMany: ({ data, skipDuplicates }: any) => {
                const stored = (rows[model] ??= [])
                for (const row of data) {
                  const isStored = row.id && stored.some((r) => r.id === row.id)
                  if (isStored && !skipDuplicates) throw new Error(`Duplicate ${model} ${row.id}`)
                  if (!isStored) stored.push({ ...row })
                }
              },
              update: ({ where, data }: any) =>
                Object.assign(
                  rows[model]!.find((r) => r.id === where.id),
                  data
                )
            }
    }
  )
  const importer = new UserUniverseImporter({ user: tx.user, $transaction: (cb: any) => cb(tx) })
  return { rows, importer }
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
it('restores planned workouts as they were saved', async () => {
  const { rows, importer } = fixture()
  const planned = {
    id: 'p',
    tss: 0,
    syncStatus: 'SYNCED',
    modifiedLocally: false,
    lastStructureEditSource: 'REMOTE_IMPORT',
    lastStructureEditedAt: '2026-01-02T03:04:05.000Z',
    structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] }
  }
  await importer.import({ profile, activities: { plannedWorkouts: [planned] } })
  expect(rows.plannedWorkout).toEqual([planned])
})
it('restores archives with links to rows they do not hold', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { rows, importer } = fixture()
  await importer.import({
    profile,
    plans: { trainingPlans: [{ id: 'plan', folderId: 'gone', fromTemplateId: 'gone' }] },
    activities: {
      workouts: [{ id: 'w', exercises: [{ id: 'we', workoutId: 'w', exerciseId: 'x' }] }]
    }
  })
  expect(rows.trainingPlan).toEqual([{ id: 'plan', folderId: null, fromTemplateId: null }])
  expect(rows.exercise).toEqual([{ id: 'x', title: 'Unknown exercise', secondaryMuscles: [] }])
  expect(rows.workoutExercise).toEqual([{ id: 'we', workoutId: 'w', exerciseId: 'x' }])
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})
it('keeps what an older archive says nothing about', async () => {
  const { rows, importer } = fixture()
  await importer.import({ profile, dashboards: { dashboards: [{ id: 'd' }] } })
  await importer.import({ profile, plans: { goals: [{ id: 'g' }] } }, { clearExisting: true })
  expect(rows).toMatchObject({ dashboard: [{ id: 'd' }], goal: [{ id: 'g' }] })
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

it('gives the import of a big account more time than a minute', async () => {
  const transaction = vi.fn(async () => ({ id: 'a' }))
  const user = { findUnique: async () => null }

  await new UserUniverseImporter({ user, $transaction: transaction }).import({ profile })

  const [, options] = transaction.mock.calls[0] as unknown as [unknown, { timeout: number }]
  expect(options.timeout).toBeGreaterThan(10 * 60 * 1000)
})
