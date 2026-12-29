import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { wellnessTools } from '../../server/utils/ai-tools/wellness'
import { prisma } from '../../server/utils/db'
import { wellnessRepository } from '../../server/utils/repositories/wellnessRepository'
import { recordedSleepHours } from '../../server/utils/wellness-edits'

vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

const userId = 'daily-wellness-tool'
const date = '2026-03-04'
const day = new Date(`${date}T00:00:00Z`)
const clean = () => prisma.user.deleteMany({ where: { id: userId } })
const save = (input: object) =>
  wellnessTools(userId, 'UTC', { aiRequireToolApproval: false }).update_daily_wellness.execute!(
    { date, ...input },
    {} as any
  )
const stored = () => prisma.wellness.findFirstOrThrow({ where: { userId } })
const sync = (values: object) =>
  wellnessRepository.upsert(userId, day, { userId, date: day, ...values }, values, 'garmin')

beforeEach(async () => {
  await clean()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
})
afterAll(clean)

it('keeps what the athlete told the chat over a later sync (CW-1588)', async () => {
  await sync({ sleepHours: 7, sleepSecs: 25200, restingHr: 52, hrv: 60 })
  expect(await save({ sleep_hours: 0, resting_hr: 48, stress: 8 })).toMatchObject({ success: true })
  await sync({ sleepHours: 6, sleepSecs: 21600, restingHr: 55, hrv: 61 })

  const record = await stored()
  expect(record).toMatchObject({ sleepSecs: 0, restingHr: 48, stress: 8, hrv: 61 })
  expect(recordedSleepHours(record)).toBe(0)
})

it('refuses values that cannot be right', async () => {
  await sync({ sleepHours: 7, sleepSecs: 25200 })
  expect(await save({ sleep_hours: 75, mood: 5 })).toMatchObject({
    success: false,
    error: expect.stringContaining('Nothing was saved')
  })
  expect(await stored()).toMatchObject({ sleepHours: 7, mood: null })
})
