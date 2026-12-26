import { afterAll, beforeAll, expect, it } from 'vitest'
import { readinessOutOf } from '../../shared/readiness'
import { prisma } from '../../server/utils/db'
import { getReadinessHistories } from '../../server/utils/readiness-scale'

const userId = 'readiness-histories'
const readiness = { old: null, new: 8 }
const sync = { source: 'intervals', changes: { ctl: { old: 1, new: 2 } } }
const created = { source: 'garmin', changes: 'created' }

const clean = () => prisma.user.deleteMany({ where: { id: userId } })

beforeAll(async () => {
  await clean()
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it('reads the scale from the needed history entries as from the whole history', async () => {
  const histories = [
    undefined,
    [],
    [sync],
    [created, sync, sync],
    [created, sync, { source: 'manual_edit', changes: { readiness } }, sync],
    [{ source: 'manual', changes: 'created', changedFields: ['readiness'] }, sync],
    [
      { source: 'manual', changes: 'created', changedFields: ['weight'] },
      { source: 'garmin', changes: { readiness } }
    ]
  ]
  await prisma.wellness.createMany({
    data: histories.map((history, day) => ({
      userId,
      date: new Date(Date.UTC(2026, 0, day + 1)),
      readiness: 8,
      history
    }))
  })
  await prisma.wellness.create({
    data: { userId, date: new Date('2026-02-01'), readiness: 80, history: [created] }
  })
  const rows = await prisma.wellness.findMany({ where: { userId }, orderBy: { date: 'asc' } })

  const needed = await getReadinessHistories(rows)

  expect(needed.size).toBe(histories.length)
  const scales = (historyOf: (row: (typeof rows)[number]) => unknown) =>
    rows.map((row) => readinessOutOf(row.readiness!, { history: historyOf(row) }))
  expect(scales(({ id }) => needed.get(id))).toEqual(scales(({ history }) => history))
  expect(scales(({ id }) => needed.get(id))).toEqual([10, 10, 10, 10, 100, 100, 10, 100])
  expect(JSON.stringify([...needed.values()])).not.toContain('ctl')
})
