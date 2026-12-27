import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../server/utils/repositories/nutritionRepository'
import {
  applyMeasurementCorrections,
  bodyMeasurementService
} from '../../server/utils/services/bodyMeasurementService'

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'repeated-writes' })
}))
vi.mock('../../server/utils/quotas/http', () => ({ assertQuotaAllowed: async () => {} }))
vi.mock('../../server/utils/gemini', () => ({
  generateStructuredAnalysis: async (prompt: string) => ({
    items: (prompt.includes('backwards')
      ? ['2026-05-02', '2026-05-01']
      : ['2026-05-01', '2026-05-02']
    ).map((day) => ({
      name: 'Rice',
      calories: 100,
      protein: 2,
      carbs: 20,
      fat: 1,
      mealType: 'lunch',
      logged_at: `${day}T12:00:00Z`
    }))
  })
}))
vi.mock('../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: async () => ({ plan: { windows: [] } }) }
}))
vi.mock('../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileLoggedMealsForDate: async () => {} }
}))

const userId = 'repeated-writes'
const day = (number: number) => new Date(Date.UTC(2026, 4, number))
const clean = () => prisma.user.deleteMany({ where: { id: userId } })

let log: (event: unknown) => Promise<any>
let createGoal: (event: unknown) => Promise<any>
beforeAll(async () => {
  log = (await import('../../server/api/nutrition/[id]/log.post')).default as any
  createGoal = (await import('../../server/api/goals/index.post')).default as any
}, 30_000)
beforeEach(async () => {
  await clean()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it('saves all days of an AI food entry or none', async () => {
  for (const number of [1, 2]) {
    await prisma.nutrition.create({ data: { userId, date: day(number), lunch: [] } })
  }
  const send = () =>
    log({
      params: { id: '2026-05-01' },
      body: { query: 'rice twice', entryId: '7b0d0c5e-3f0f-4d0e-9a56-0f0a4a4f5a11' }
    })
  const lunches = async () =>
    (await prisma.nutrition.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
      (row) => (row.lunch as any[]).length
    )

  const write = nutritionRepository.updateWithVersionCheck.bind(nutritionRepository)
  const spy = vi
    .spyOn(nutritionRepository, 'updateWithVersionCheck')
    .mockImplementationOnce(write)
    .mockResolvedValueOnce(CONCURRENT_UPDATE_CONFLICT)
  await expect(send()).rejects.toMatchObject({ statusCode: 409 })
  expect(await lunches()).toEqual([0, 0])

  spy.mockRestore()
  await send()
  await send()
  expect(await lunches()).toEqual([1, 1])
})

it('lets two entries over the same days in another order not lock each other out', async () => {
  for (const number of [1, 2]) {
    await prisma.nutrition.create({ data: { userId, date: day(number), lunch: [] } })
  }
  // Each entry has read its first day and written it before the other one goes on
  const write = nutritionRepository.updateWithVersionCheck.bind(nutritionRepository)
  let started = 0
  let bothStarted = () => {}
  const both = new Promise<void>((resolve) => (bothStarted = resolve))
  const spy = vi
    .spyOn(nutritionRepository, 'updateWithVersionCheck')
    .mockImplementation(async (...args) => {
      if (++started === 2) bothStarted()
      if (started <= 2) await both
      return write(...args)
    })

  const results = await Promise.allSettled(
    ['rice', 'rice backwards'].map((query) =>
      log({ params: { id: '2026-05-01' }, body: { query } })
    )
  )
  spy.mockRestore()

  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
    reason: { statusCode: 409 }
  })
})

it('keeps the changes of a goal when its creation is sent again', async () => {
  const id = '3f1c7f0e-6a63-4b0e-9d0c-2f8a5b1f7c11'
  const body = { id, type: 'CONSISTENCY', title: 'Routine', currentValue: 1 }
  const send = (fields = {}) => createGoal({ body: { ...body, ...fields } })

  await send()
  // Not edited since: a form changed after a lost answer still applies
  await send({ title: 'Changed in the form' })
  expect(await prisma.goal.findUnique({ where: { id } })).toMatchObject({
    title: 'Changed in the form'
  })

  await send({ title: 'Changed once more' })
  expect(await prisma.goal.findUnique({ where: { id } })).toMatchObject({
    title: 'Changed once more'
  })

  await prisma.goal.deleteMany({ where: { id } })
  await send()
  await prisma.goal.update({ where: { id }, data: { title: 'Edited', currentValue: 5 } })
  await expect(send()).resolves.toMatchObject({ success: true, goal: { id, title: 'Edited' } })
  expect(await prisma.goal.findUnique({ where: { id } })).toMatchObject({
    title: 'Edited',
    currentValue: 5
  })
})

it('clears a measurement that was moved to the cleared day', async () => {
  const from = await prisma.wellness.create({ data: { userId, date: day(1), weight: 70 } })
  const to = await prisma.wellness.create({ data: { userId, date: day(2) } })
  await prisma.bodyMeasurementEntry.create({
    data: {
      userId,
      recordedAt: day(2),
      metricKey: 'weight',
      value: 70,
      unit: 'kg',
      source: 'garmin',
      sourceRefType: 'wellness',
      sourceRefId: from.id,
      customMetrics: { userEdited: true, previousValues: [70] }
    }
  })
  const shown = async () =>
    (await applyMeasurementCorrections(userId, [to])).map((row) => row.weight)
  expect(await shown()).toEqual([70])

  await bodyMeasurementService.recordWellnessMetrics(userId, to, 'manual_edit', ['weight'])

  expect(await shown()).toEqual([null])
})

it('takes over a new day of the race when the creation of its goal is sent again (CW-1460)', async () => {
  const id = '3f1c7f0e-6a63-4b0e-9d0c-2f8a5b1f7c12'
  const send = (title: string, date: string) =>
    createGoal({ body: { id, type: 'EVENT', title, eventData: { title, date } } })
  const read = () => prisma.goal.findUnique({ where: { id }, include: { events: true } })

  await send('Race', '2099-05-01T00:00:00.000Z')
  await send('Moved', '2099-05-08T00:00:00.000Z')
  const moved = {
    title: 'Moved',
    targetDate: new Date('2099-05-08'),
    events: [{ title: 'Moved', date: new Date('2099-05-08') }]
  }
  expect(await read()).toMatchObject(moved)

  await prisma.goal.update({ where: { id }, data: { priority: 'HIGH' } })
  await send('Race', '2099-05-01T00:00:00.000Z')
  expect(await read()).toMatchObject({ ...moved, priority: 'HIGH' })
})

it('keeps a corrected race when the creation of its goal is sent again (CW-1462)', async () => {
  const id = '3f1c7f0e-6a63-4b0e-9d0c-2f8a5b1f7c13'
  const send = (title: string) =>
    createGoal({
      body: { id, type: 'EVENT', title, eventData: { title, date: '2099-05-01T00:00:00.000Z' } }
    })
  const title = async () => (await prisma.event.findUniqueOrThrow({ where: { id } })).title

  await send('Race')
  await send('Second try')
  await send('Third try')
  expect(await title()).toBe('Third try')

  await prisma.event.update({ where: { id }, data: { title: 'Corrected' } })
  await send('Third try')
  expect(await title()).toBe('Corrected')
})
