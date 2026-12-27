import type { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { findActiveRunTags } from '../task-dispatcher'
import { checkQuota, type QuotaCheckOptions } from './engine'

export type ReportQuotaOperation = 'custom_report_generation' | 'unified_report_generation'

/** Audit entry of a weekly report that nobody asked for. It takes nothing from the allowance. */
export const AUTO_WEEKLY_SUMMARY_ACTION = 'AUTO_WEEKLY_SUMMARY'

/** Longer than all attempts of a report and their waits. A quiet one has lost its job. */
export const STALE_REPORT_MS = 60 * 60 * 1000

/** Older unfinished reports are not looked at again, and left as they are. */
export const STRANDED_REPORT_WINDOW_MS = 7 * 24 * STALE_REPORT_MS

/** Custom reports without a template have an allowance of their own. */
const PLAIN_CUSTOM = { type: 'CUSTOM', templateId: null }

/** Unfinished reports that hold a unit which is not part of the logged usage yet. */
async function countReservedReports(
  tx: Prisma.TransactionClient,
  userId: string,
  operation: ReportQuotaOperation
) {
  const unfinished = await tx.report.findMany({
    where: {
      userId,
      status: { in: ['PENDING', 'PROCESSING'] },
      updatedAt: { gte: new Date(Date.now() - STRANDED_REPORT_WINDOW_MS) },
      ...(operation === 'custom_report_generation'
        ? PLAIN_CUSTOM
        : { type: { not: 'ATHLETE_PROFILE' }, NOT: PLAIN_CUSTOM })
    },
    select: { id: true, updatedAt: true }
  })
  // A report that has been quiet for long holds its unit only while its run is still there.
  const isQuiet = ({ updatedAt }: { updatedAt: Date }) =>
    updatedAt.getTime() < Date.now() - STALE_REPORT_MS
  const quietTags = unfinished.filter(isQuiet).map(({ id }) => `report:${id}`)
  const waiting = quietTags.length ? await findActiveRunTags(userId, quietTags) : new Set<string>()
  const active = unfinished.filter(
    (report) => !isQuiet(report) || waiting.has(`report:${report.id}`)
  )
  if (active.length === 0) return 0

  const ids = active.map((report) => report.id)
  const logged = await tx.llmUsage.findMany({
    where: { userId, entityId: { in: ids }, success: true, counted: true },
    select: { entityId: true }
  })
  const automatic = await tx.auditLog.findMany({
    where: { userId, action: AUTO_WEEKLY_SUMMARY_ACTION, resourceId: { in: ids } },
    select: { resourceId: true }
  })
  const free = new Set([
    ...logged.map((usage) => usage.entityId),
    ...automatic.map((entry) => entry.resourceId)
  ])
  return ids.filter((id) => !free.has(id)).length
}

/**
 * Creates a report that holds one unit of the allowance until it is finished or failed. Throws the
 * quota error when the usage and the unfinished reports leave no room for another one.
 */
export async function createReportWithinAllowance(
  data: Prisma.ReportUncheckedCreateInput,
  operation: ReportQuotaOperation,
  check: (options: QuotaCheckOptions) => Promise<unknown> = (options) =>
    checkQuota(data.userId, operation, options)
) {
  return prisma.$transaction(async (tx) => {
    // Makes concurrent requests see each other's reports, without blocking inserts of rows that
    // reference the user.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${data.userId} FOR NO KEY UPDATE`
    await check({ client: tx, reserved: await countReservedReports(tx, data.userId, operation) })
    return tx.report.create({ data })
  })
}
