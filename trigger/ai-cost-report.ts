import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import type { Prisma } from '@prisma/client'
import { formatAiCostReport, readAiCosts, type AiCostReport } from '../server/utils/ai-cost-report'
import { prisma } from '../server/utils/db'
import { sendEmail } from '../server/utils/email'

const REPORT_HOUR_UTC = 5

/** Reports unless an earlier report matches. The row comes after the email, so a failure is retried. */
async function reportOnce(
  action: string,
  day: string,
  earlier: Prisma.AuditLogWhereInput,
  costs: () => Promise<AiCostReport>
) {
  if (await prisma.auditLog.findFirst({ where: { action, ...earlier } })) return false

  const { subject, text } = formatAiCostReport(await costs())
  logger.log(`[AI Cost] ${subject}\n${text}`)
  const to = process.env.AI_COST_REPORT_EMAIL
  if (to && process.env.DISABLE_EMAILS !== 'true') {
    await sendEmail({ to, subject, text, html: `<pre>${text}</pre>` })
  }
  await prisma.auditLog.create({ data: { action, resourceType: 'LlmUsage', resourceId: day } })
  return true
}

/**
 * Hourly: warns once in 24 hours when the last 24 hours cost far more than usual, and reports the
 * previous UTC day each morning. Without AI_COST_REPORT_EMAIL both only go to the log.
 */
export const aiCostReportCron = task({
  id: 'ai-cost-report-cron',
  maxDuration: 300,
  run: async () => {
    const now = new Date()
    const today = now.toISOString().slice(0, 10)

    const current = await readAiCosts(now)
    const warned =
      current.jumped &&
      (await reportOnce(
        'AI_COST_WARNING',
        today,
        { createdAt: { gt: current.from } },
        async () => current
      ))
    const reported =
      now.getUTCHours() >= REPORT_HOUR_UTC &&
      (await reportOnce('AI_COST_REPORT', today, { resourceId: today }, () =>
        readAiCosts(new Date(`${today}T00:00:00Z`))
      ))

    return { success: true, warned, reported }
  }
})
