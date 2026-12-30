import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { wellnessTools } from '../../server/utils/ai-tools/wellness'
import { pinApprovalTargets, refuseChangedRecord } from '../../server/utils/chat/approval-pins'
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

it('keeps a value that was saved after the check of the approval (CW-1596)', async () => {
  await save({ mood: 4 })
  const args = { date, mood: 6 }
  const toolName = 'update_daily_wellness'
  const [approval] = await pinApprovalTargets(userId, [{ toolName, args }])
  const approve = () =>
    wellnessTools(userId, 'UTC', { aiRequireToolApproval: true }).update_daily_wellness.execute!(
      args,
      { context: { refuseIfChanged: (row: unknown) => refuseChangedRecord(approval!, row) } } as any
    )

  await save({ mood: 8 })
  expect(await approve()).toMatchObject({ success: false })
  expect((await stored()).mood).toBe(8)

  await save({ mood: 4, stress: 3 })
  expect(await approve()).toMatchObject({ success: true })
  expect(await stored()).toMatchObject({ mood: 6, stress: 3 })
})
