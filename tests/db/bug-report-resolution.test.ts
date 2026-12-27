import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'

const userId = randomUUID()
const report = { userId, title: 'Resolution', description: 'Status history' }

beforeAll(async () => {
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.test` },
    select: { id: true }
  })
})
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

it('records the resolution once and clears it when reopened', async () => {
  const opened = await prisma.bugReport.create({ data: report })
  expect(opened.status).toBe('OPEN')
  expect(opened.resolvedAt).toBeNull()
  const where = { id: opened.id }
  const resolved = await prisma.bugReport.update({ where, data: { status: 'RESOLVED' } })
  expect(resolved.resolvedAt).toBeInstanceOf(Date)
  const edited = await prisma.bugReport.update({
    where,
    data: { priority: 'HIGH', updatedAt: new Date('2026-03-20T12:00:00Z') }
  })
  expect(edited.resolvedAt).toEqual(resolved.resolvedAt)
  const reopened = await prisma.bugReport.update({ where, data: { status: 'OPEN' } })
  expect(reopened.resolvedAt).toBeNull()
})

it('keeps the previous updatedAt on the first edit of a legacy resolution', async () => {
  const updatedAt = new Date('2026-02-02T12:34:56.789Z')
  const legacy = await prisma.$transaction(async (tx) => {
    // Recreate the state of a resolved row from before the trigger was installed.
    await tx.$executeRaw`ALTER TABLE "BugReport" DISABLE TRIGGER bug_report_resolution`
    const row = await tx.bugReport.create({
      data: { ...report, status: 'RESOLVED', createdAt: new Date('2026-02-01'), updatedAt }
    })
    await tx.$executeRaw`ALTER TABLE "BugReport" ENABLE TRIGGER bug_report_resolution`
    return row
  })
  expect(legacy.resolvedAt).toBeNull()
  const edited = await prisma.bugReport.update({
    where: { id: legacy.id },
    data: { title: 'Updated title' }
  })
  expect(edited.resolvedAt).toEqual(updatedAt)
})
