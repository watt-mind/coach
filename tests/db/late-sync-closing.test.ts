import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { refreshFuelingAfterImport } from '../../server/utils/nutrition/refresh-stored-fueling'
import { nutritionTools } from '../../server/utils/ai-tools/nutrition'
import { metabolicService } from '../../server/utils/services/metabolicService'

// Only saves work, and needs Redis.
vi.mock('../../server/utils/shared-lock', () => ({ waitForSharedLock: async () => async () => {} }))

const userId = 'late-sync-closing'
const day = (date: string) => new Date(`${date}T00:00:00Z`)
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const endings = async () =>
  Object.fromEntries(
    (await prisma.nutrition.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
      (row) => [row.date.toISOString().slice(0, 10), row.endingGlycogenPercentage]
    )
  )
const rides = (dates: string[]) =>
  prisma.workout.createMany({
    data: dates.map((date, index) => ({
      userId,
      externalId: `ride-${index}`,
      source: 'garmin',
      title: 'Ride',
      type: 'Ride',
      date: new Date(date),
      durationSec: 7200,
      intensity: 0.8,
      tss: 128,
      kilojoules: 1500
    }))
  })

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T09:00:00Z') })
  await clear()
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.test`,
      timezone: 'UTC',
      ftp: 250,
      weight: 70,
      nutritionTrackingEnabled: true
    }
  })
  await prisma.nutrition.createMany({
    data: ['2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14', '2026-06-15'].map((date) => ({
      userId,
      date: day(date),
      carbs: 300,
      calories: 2200
    }))
  })
  for (const date of ['2026-06-11', '2026-06-12', '2026-06-14']) {
    await metabolicService.finalizeDay(userId, day(date))
  }
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  await clear()
})

it('closes the days from a late ride on again, in order (CW-1540)', async () => {
  const before = await endings()
  const finalize = vi.spyOn(metabolicService, 'finalizeDay')
  await refreshFuelingAfterImport(userId, 'Test', () => rides(['2026-06-12T08:00:00Z']))

  expect(finalize.mock.calls.map(([, date]) => date)).toEqual([
    day('2026-06-12'),
    day('2026-06-14')
  ])
  const after = await endings()
  expect(after['2026-06-12']).toBeLessThan(before['2026-06-12']!)
  expect(after['2026-06-11']).toBe(before['2026-06-11'])
  // Neither was closed: one because its night was missed, the other because it is today
  expect([after['2026-06-13'], after['2026-06-15']]).toEqual([null, null])
})

it('closes each day once for an import of years of activities', async () => {
  const finalize = vi.spyOn(metabolicService, 'finalizeDay')
  const start = Date.parse('2025-02-01T08:00:00Z')
  await refreshFuelingAfterImport(userId, 'Test', () =>
    rides(Array.from({ length: 499 }, (_, i) => new Date(start + i * 86_400_000).toISOString()))
  )
  expect(finalize.mock.calls.map(([, date]) => date)).toEqual(
    ['2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14'].map(day)
  )
})

it('stops at the first day that ends as before', async () => {
  await metabolicService.finalizeDay(userId, day('2026-06-13'))
  await metabolicService.finalizeDay(userId, day('2026-06-14'))
  const finalize = vi.spyOn(metabolicService, 'finalizeDay')
  await metabolicService.recloseDays(userId, [day('2026-06-11'), day('2026-06-12')])
  // The day after the last changed one can have food of it in the gut
  expect(finalize.mock.calls.map(([, date]) => date)).toEqual(
    ['2026-06-11', '2026-06-12', '2026-06-13'].map(day)
  )
})

it('closes the day of a deleted ride again', async () => {
  const before = await endings()
  await rides(['2026-06-12T08:00:00Z'])
  await metabolicService.refreshFuelingPlanForWorkout(userId, new Date('2026-06-12T08:00:00Z'))
  expect((await endings())['2026-06-12']).toBeLessThan(before['2026-06-12']!)
  await prisma.workout.deleteMany({ where: { userId } })
  await metabolicService.refreshFuelingPlanForWorkout(userId, new Date('2026-06-12T08:00:00Z'))
  expect((await endings())['2026-06-12']).toBeCloseTo(before['2026-06-12']!, 5)
})

it('closes the days from a food that the chat logged later on again (CW-1588)', async () => {
  const before = await endings()
  const tools = nutritionTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
  const pasta = { name: 'Pasta', calories: 1600, protein: 40, carbs: 320, fat: 10 }
  const result = await tools.log_nutrition_meal.execute!(
    { date: '2026-06-12', meal_type: 'dinner', items: [pasta] },
    { toolCallId: '1', messages: [] } as any
  )
  expect(result).not.toHaveProperty('error')
  const after = await endings()
  expect(after['2026-06-12']).not.toBe(before['2026-06-12'])
  expect(after['2026-06-11']).toBe(before['2026-06-11'])
  expect([after['2026-06-13'], after['2026-06-15']]).toEqual([null, null])
})

it('closes a day whose food came in after the next day was closed (CW-1596)', async () => {
  await prisma.nutrition.updateMany({
    where: { userId, date: { in: [day('2026-06-11'), day('2026-06-12')] } },
    data: { endingGlycogenPercentage: null, endingFluidDeficit: null }
  })
  const before = await endings()
  const finalize = vi.spyOn(metabolicService, 'finalizeDay')

  await metabolicService.recloseDays(userId, [day('2026-06-10')])
  // The 10th has no log
  expect((await endings())['2026-06-13']).toBeNull()
  finalize.mockClear()

  await metabolicService.recloseDays(userId, [day('2026-06-12')])
  expect(finalize.mock.calls.map(([, date]) => date)).toEqual(
    ['2026-06-12', '2026-06-13', '2026-06-14'].map(day)
  )
  const after = await endings()
  expect(after['2026-06-11']).toBeNull()
  expect(after['2026-06-13']).not.toBeNull()
  expect(after['2026-06-14']).not.toBe(before['2026-06-14'])

  finalize.mockClear()
  await metabolicService.recloseDays(userId, [day('2026-06-14'), day('2026-06-15')])
  expect(finalize).toHaveBeenCalledOnce()
})

it('closes the next day again after a meal just before midnight (CW-1602)', async () => {
  await rides(['2026-06-12T08:00:00Z'])
  for (const date of ['2026-06-12', '2026-06-13', '2026-06-14']) {
    await metabolicService.finalizeDay(userId, day(date))
  }
  const before = await endings()
  await prisma.nutrition.update({
    where: { userId_date: { userId, date: day('2026-06-12') } },
    data: {
      carbs: 380,
      calories: 2520,
      snacks: [{ id: 'late', name: 'Rice', carbs: 80, calories: 320, logged_at: '23:55' }]
    }
  })
  await metabolicService.recloseDays(userId, [day('2026-06-12')])
  const after = await endings()
  expect(after['2026-06-12']).toBe(before['2026-06-12'])
  expect(after['2026-06-13']).toBeGreaterThan(before['2026-06-13']!)
})
