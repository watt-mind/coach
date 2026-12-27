import { createHash } from 'node:crypto'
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

const findUnfinishedReports = (
  db: Pick<Prisma.TransactionClient, 'report'>,
  userId: string,
  operation: ReportQuotaOperation
) =>
  db.report.findMany({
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

/**
 * The reports that have been quiet for long and whose run is gone, so that they hold no unit. Asks
 * the queue, which can take longer than a transaction may last: call it before that begins.
 */
async function findLostReports(userId: string, operation: ReportQuotaOperation) {
  const quiet = (await findUnfinishedReports(prisma, userId, operation)).filter(
    ({ updatedAt }) => updatedAt.getTime() < Date.now() - STALE_REPORT_MS
  )
  if (quiet.length === 0) return new Set<string>()
  const tags = quiet.map(({ id }) => `report:${id}`)
  const waiting = await findActiveRunTags(userId, tags)
  return new Set(quiet.map(({ id }) => id).filter((id) => !waiting.has(`report:${id}`)))
}

/** Unfinished reports that hold a unit which is not part of the logged usage yet. */
async function countReservedReports(
  tx: Prisma.TransactionClient,
  userId: string,
  operation: ReportQuotaOperation,
  lostIds: Set<string>
) {
  const unfinished = await findUnfinishedReports(tx, userId, operation)
  const active = unfinished.filter(({ id }) => !lostIds.has(id))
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

/** The id of the report that a request with this ID creates, for each try after a failed one. */
function requestedReportId(userId: string, requestId: string, attempt: number) {
  const hash = createHash('sha256').update(`${userId}:${requestId}:${attempt}`).digest('hex')
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    `a${hash.slice(17, 20)}`,
    hash.slice(20, 32)
  ].join('-')
}

/**
 * The report that an earlier request with the same ID has created, or else the id for a new one. A
 * failed report doesn't count: the athlete asks for another try.
 */
export async function findRequestedReport(
  userId: string,
  requestId: string,
  db: Pick<Prisma.TransactionClient, 'report'> = prisma
) {
  for (let attempt = 0; ; attempt++) {
    const id = requestedReportId(userId, requestId, attempt)
    const report = await db.report.findUnique({ where: { id } })
    if (report?.status !== 'FAILED') return { id, report }
  }
}

/**
 * Creates a report that holds one unit of the allowance until it is finished or failed. Throws the
 * quota error when the usage and the unfinished reports leave no room for another one. With a
 * `requestId` a repeated request gets the report of the first one, marked as `repeated`.
 */
export async function createReportWithinAllowance(
  data: Prisma.ReportUncheckedCreateInput,
  operation: ReportQuotaOperation,
  check: (options: QuotaCheckOptions) => Promise<unknown> = (options) =>
    checkQuota(data.userId, operation, options),
  requestId?: string | null
) {
  const lostIds = await findLostReports(data.userId, operation)
  return prisma.$transaction(async (tx) => {
    // Makes concurrent requests see each other's reports, without blocking inserts of rows that
    // reference the user.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${data.userId} FOR NO KEY UPDATE`
    const requested = requestId ? await findRequestedReport(data.userId, requestId, tx) : null
    if (requested?.report) return { ...requested.report, repeated: true }
    const reserved = await countReservedReports(tx, data.userId, operation, lostIds)
    await check({ client: tx, reserved })
    const report = await tx.report.create({
      data: requested ? { ...data, id: requested.id } : data
    })
    return { ...report, repeated: false }
  })
}
