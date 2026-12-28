import { AbortTaskRunError } from '@trigger.dev/sdk/v3'
import { prisma } from './db'
import { isRecordNotFoundError } from './integration-sync-status'
import { releaseReportUsage } from './quotas/run-usage'
import { isRetryAttempt, willRetryTask, type TaskAttemptContext } from './task-retry'

/**
 * Status rules of AI analyses that are stored on a row and can be started again by the user.
 *
 * A run whose attempt fails keeps the row PROCESSING while another attempt will follow, so the
 * user is not told to start a second run. A later attempt therefore only owns a row that is still
 * PROCESSING: any other status was written by a newer run, by an edit or by the user.
 */
export function getOwnedAnalysisStatuses(context?: TaskAttemptContext): string[] {
  return isRetryAttempt(context)
    ? ['PROCESSING']
    : ['NOT_STARTED', 'PENDING', 'PROCESSING', 'FAILED']
}

/**
 * Statuses an attempt may start from. PENDING counts for a retry too: the first attempt may have
 * failed before it could write to the database, and nothing else would pick the row up again.
 */
export function getStartableAnalysisStatuses(context?: TaskAttemptContext): string[] {
  return [...new Set([...getOwnedAnalysisStatuses(context), 'PENDING'])]
}

/**
 * Statuses the first attempt of a queued workout analysis may claim. When an athlete asks again
 * while an automatic job has waited for long, both jobs are queued. The automatic one may then end
 * without an analysis, for a reason that does not hold for the request of the athlete.
 */
export function getClaimableAnalysisStatuses(source: 'AUTOMATIC' | 'MANUAL'): string[] {
  return source === 'AUTOMATIC'
    ? ['PENDING']
    : ['PENDING', 'NOT_STARTED', 'QUOTA_EXCEEDED', 'SKIPPED_UNSUPPORTED_TYPE']
}

/** A run that finds no workout to claim uses it to tell a deleted workout from one that is taken. */
export async function workoutExists(id: string): Promise<boolean> {
  return Boolean(await prisma.workout.findUnique({ where: { id }, select: { id: true } }))
}

/** A result is dropped when another run has completed the row or is queued to do so. */
export const ANALYSIS_RESULT_STATUSES = ['NOT_STARTED', 'PROCESSING', 'FAILED']

export function getFailedAttemptStatus(error: unknown, context?: TaskAttemptContext): string {
  return willRetryTask(error, context) ? 'PROCESSING' : 'FAILED'
}

export const SUPERSEDED_RUN_RESULT = { success: true, skipped: true, reason: 'SUPERSEDED' }

/**
 * Marks a report as PROCESSING. Every request creates its own report, so a later attempt only has
 * to stop when the report is completed or gone. Returns `false` in that case.
 */
export async function startReportAttempt(
  reportId: string,
  context?: TaskAttemptContext
): Promise<boolean> {
  if (isRetryAttempt(context)) {
    const { count } = await prisma.report.updateMany({
      where: { id: reportId, status: { not: 'COMPLETED' } },
      data: { status: 'PROCESSING' }
    })
    // An attempt that died after the model had answered could not do this itself.
    if (count > 0) await releaseReportUsage(reportId)
    return count > 0
  }

  try {
    await prisma.report.update({ where: { id: reportId }, data: { status: 'PROCESSING' } })
    return true
  } catch (error) {
    if (isRecordNotFoundError(error)) throw new AbortTaskRunError('Report not found')
    throw error
  }
}

const hasText = (value: unknown) => typeof value === 'string' && value.trim() !== ''

/**
 * An answer can fit the schema and still say nothing. Thrown in an attempt, so that another one
 * follows and the report takes nothing from the allowance. Only checks what the schema asks for.
 */
export function assertReportHasContent(analysis: any, schema: any) {
  const asked = schema?.properties ?? {}
  const hasSummary = !asked.executive_summary || hasText(analysis?.executive_summary)
  const hasSection =
    !asked.sections ||
    (Array.isArray(analysis?.sections) &&
      analysis.sections.some(
        (section: any) =>
          Array.isArray(section?.analysis_points) && section.analysis_points.some(hasText)
      ))
  if (!hasSummary || !hasSection) throw new Error('The report came back without an analysis')
}

/** Gives back the allowance, and marks a report as FAILED unless another attempt will follow. */
export async function failReportAttempt(
  reportId: string,
  error: unknown,
  context?: TaskAttemptContext
): Promise<void> {
  await releaseReportUsage(reportId)
  if (willRetryTask(error, context)) return
  try {
    await prisma.report.update({
      where: { id: reportId, status: { not: 'COMPLETED' } },
      data: { status: 'FAILED' }
    })
  } catch (updateError) {
    // The user deleted the report, or another worker completed it while this one hung.
    // The caller rethrows the original error.
    if (!isRecordNotFoundError(updateError)) throw updateError
  }
}
