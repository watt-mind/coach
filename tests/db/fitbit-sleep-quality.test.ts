import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'

const userId = 'fitbit-sleep-quality-user'

beforeEach(async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })
})
afterEach(async () => {
  await prisma.user.delete({ where: { id: userId } })
})

it('rescales only old quality percentages attributable to a Fitbit night', async () => {
  const created = { source: 'fitbit', changes: 'created' }
  const garmin = { source: 'garmin', changes: 'created' }
  const quality = { sleepQuality: { old: null, new: 93 } }
  const cases = [
    [93, [created], 9],
    [95, [created, { source: 'garmin', changes: { hrv: { new: 55 } } }], 10],
    [11, [created], 1],
    [10, [created], 10],
    [93, [garmin, { source: 'fitbit', changes: quality }], 93],
    [93, [garmin, { source: 'fitbit', sleepSource: 'fitbit', changes: quality }], 9],
    [
      93,
      [garmin, { source: 'fitbit', changes: { ...quality, sleepSecs: { old: null, new: 25200 } } }],
      9
    ],
    [93, [created, { source: 'garmin', sleepSource: 'garmin', changes: {} }], 93],
    [93, [created, { source: 'whoop', sleepSource: null, changes: {} }], 93],
    [93, [created, { source: 'manual_edit', changes: quality }], 93],
    [93, [created, { source: 'fitbit', athleteEntry: true, changes: quality }], 93],
    [93, [created, { source: 'intervals', changes: quality }], 93],
    [93, [], 93],
    [93, null, 93],
    [93, {}, 93]
  ] as const
  await prisma.wellness.createMany({
    data: cases.map(([sleepQuality, history], index) => ({
      userId,
      date: new Date(Date.UTC(2026, 0, index + 1)),
      sleepQuality,
      history: (history ?? undefined) as any,
      lastSource: history === null ? 'fitbit' : 'garmin'
    }))
  })

  const sql = readFileSync(
    'prisma/migrations/20261226190000_normalize_fitbit_sleep_quality/migration.sql',
    'utf8'
  )
  for (let run = 0; run < 2; run++) {
    await prisma.$executeRawUnsafe(sql)
    const rows = await prisma.wellness.findMany({
      where: { userId },
      orderBy: { date: 'asc' },
      select: { sleepQuality: true }
    })
    expect(rows.map((row) => row.sleepQuality)).toEqual(cases.map(([, , expected]) => expected))
  }
})
