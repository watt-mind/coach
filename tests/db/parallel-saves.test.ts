import { afterEach, expect, it, vi } from 'vitest'

const userId = 'parallel-saves-user'
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message ?? err.statusMessage), err)
)
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'parallel-saves-user' })
}))

const { prisma } = await import('../../server/utils/db')
vi.stubGlobal('prisma', prisma)
const saveNutrition = (await import('../../server/api/profile/nutrition.post')).default as any
const saveDashboard = (await import('../../server/api/analytics/dashboards/index.post'))
  .default as any

afterEach(() => prisma.user.deleteMany({ where: { id: userId } }))

const createUser = () =>
  prisma.user.create({
    data: { id: userId, email: `${userId}@example.com`, nutritionTrackingEnabled: false }
  })

it('refuses one of two partial nutrition saves that contradict each other', async () => {
  await createUser()
  await saveNutrition({ body: { fuelState1Trigger: 0.7, fuelState2Trigger: 0.85 } })

  for (let round = 0; round < 5; round++) {
    const results = await Promise.allSettled([
      saveNutrition({ body: { fuelState1Trigger: 0.8 } }),
      saveNutrition({ body: { fuelState2Trigger: 0.75 } })
    ])

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    const stored = await prisma.userNutritionSettings.findUniqueOrThrow({ where: { userId } })
    expect(stored.fuelState2Trigger).toBeGreaterThan(stored.fuelState1Trigger)
    await prisma.userNutritionSettings.update({
      where: { userId },
      data: { fuelState1Trigger: 0.7, fuelState2Trigger: 0.85 }
    })
  }
})

it('keeps a new widget and a new date range that are saved together', async () => {
  await createUser()
  const { id } = await saveDashboard({ body: { name: 'Main', layout: [] } })

  for (let round = 0; round < 5; round++) {
    const widget = { instanceId: `w${round}` }
    const dateRange = { type: 'rolling', value: `${round + 1}d` }
    await saveDashboard({ body: { id, layout: [] } })

    await Promise.all([
      saveDashboard({ body: { id, layout: [widget] } }),
      saveDashboard({ body: { id, dateRange } })
    ])

    const { layout } = await prisma.dashboard.findUniqueOrThrow({ where: { id } })
    expect(layout).toMatchObject([{ _meta: { dateRange } }, widget])
  }
})

it('saves only one of two layouts that were made from the same version', async () => {
  await createUser()
  const { id } = await saveDashboard({ body: { name: 'Main', layout: [] } })

  for (let round = 0; round < 5; round++) {
    // As a browser knows it
    const { updatedAt } = JSON.parse(
      JSON.stringify(await prisma.dashboard.findUniqueOrThrow({ where: { id } }))
    )
    const save = (instanceId: string) =>
      saveDashboard({ body: { id, layout: [{ instanceId }], updatedAt } })
    const results = await Promise.allSettled([save('a'), save('b')])
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  }
})

it('keeps every chart that is pinned at the same time', async () => {
  await createUser()
  const { id } = await saveDashboard({ body: { name: 'Main', layout: [] } })
  const pin = (instanceId: string) => saveDashboard({ body: { id, addWidgets: [{ instanceId }] } })
  await Promise.all(['a', 'b', 'c'].map(pin))

  const { layout } = await prisma.dashboard.findUniqueOrThrow({ where: { id } })
  expect(
    (layout as any[])
      .slice(1)
      .map((widget) => widget.instanceId)
      .sort()
  ).toEqual(['a', 'b', 'c'])
})
