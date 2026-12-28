import { afterEach, expect, it } from 'vitest'
import { failReportAttempt } from '../../server/utils/analysis-run'
import { prisma } from '../../server/utils/db'

const userId = 'report-attempts-user'

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})

it('fails an open report and leaves one that another worker completed', async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })
  const report = (status: string) =>
    prisma.report.create({
      data: {
        userId,
        type: 'CUSTOM',
        status,
        dateRangeStart: new Date('2026-11-02T00:00:00Z'),
        dateRangeEnd: new Date('2026-11-08T00:00:00Z')
      }
    })
  const reports = [await report('PROCESSING'), await report('COMPLETED')]
  for (const { id } of reports) await failReportAttempt(id, new Error('Model timed out'))
  await failReportAttempt('deleted-report', new Error('Model timed out'))

  const statuses = await Promise.all(
    reports.map(({ id }) => prisma.report.findUnique({ where: { id }, select: { status: true } }))
  )
  expect(statuses).toEqual([{ status: 'FAILED' }, { status: 'COMPLETED' }])
})
