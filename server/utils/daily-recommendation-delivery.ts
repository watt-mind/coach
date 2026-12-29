import { allowsAutomaticAi } from './ai-consent'
import { getDecisionLabel } from './daily-recommendation-email'
import { formatDateUTC, getUserLocalDate } from './date'
import { prisma } from './db'
import { findTodaysRecommendationRun, FINISHED_STATUSES } from './recommendation-inputs'
import { renewRecommendationAfterSync } from './recommendation-renewal'

type Athlete = {
  id: string
  timezone: string | null
  aiAutoAnalyzeReadiness: boolean
  aiConsentGranted: boolean | null
}

/**
 * Whether the advice is not to be sent: Today no longer shows it, or what it was made for has
 * changed so much that it would mislead, such as by an illness. Only for the latter a new one is
 * started, within the daily limit, which emails itself. `today` is the athlete's calendar day.
 */
export async function withholdMisleadingAdvice(athlete: Athlete, today: Date) {
  const { isMisleading, isObsolete } = await findTodaysRecommendationRun(athlete.id, today)
  if (!isMisleading) return isObsolete
  if (athlete.aiAutoAnalyzeReadiness && allowsAutomaticAi(athlete)) {
    const day = today.toISOString().slice(0, 10)
    await renewRecommendationAfterSync(athlete.id, athlete.timezone || 'UTC', false, day)
  }
  return true
}

const EVENT_PREFIX = 'DAILY_RECOMMENDATION_'

/**
 * What a daily recommendation email that waited may still say: the latest advice of its day, or why
 * nothing is to be sent, such as after the athlete deleted it. Null when its event names no
 * recommendation.
 */
export async function findAdviceToSend(athlete: Athlete, eventKey: string) {
  if (!eventKey?.startsWith(EVENT_PREFIX)) return null
  const id = eventKey.slice(EVENT_PREFIX.length)
  if (!id) return null
  const queued = await prisma.activityRecommendation.findFirst({
    where: { id, userId: athlete.id },
    select: { date: true }
  })
  if (!queued) return { withheld: 'Daily recommendation was deleted' }
  const today = getUserLocalDate(athlete.timezone || 'UTC')
  if (formatDateUTC(queued.date) !== formatDateUTC(today)) {
    return { withheld: 'Daily recommendation expired' }
  }
  const latest = await prisma.activityRecommendation.findFirst({
    where: { userId: athlete.id, date: queued.date, status: { in: FINISHED_STATUSES } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, recommendation: true, reasoning: true, analysisJson: true }
  })
  if (!latest) return { withheld: 'Daily recommendation was deleted' }
  if (latest.status === 'DISMISSED') return { withheld: 'Daily recommendation was dismissed' }
  if (await withholdMisleadingAdvice(athlete, today)) {
    return { withheld: 'Daily recommendation is out of date' }
  }
  const { guardrails } = (latest.analysisJson ?? {}) as {
    guardrails?: { targetPlannedWorkout?: unknown }
  }
  return {
    eventKey: `${EVENT_PREFIX}${latest.id}`,
    decision: getDecisionLabel(latest.recommendation, !!guardrails?.targetPlannedWorkout),
    reasoning: latest.reasoning
  }
}
