import { createHash } from 'node:crypto'
import { prisma } from './db'

const DAY_MS = 24 * 60 * 60 * 1000

/** `ingest-all` writes this action too when a sync starts the recommendation. */
export const AUTO_RUN_ACTION = 'AUTO_ANALYZE_READINESS'
/** Marks the runs of the daily email job. */
export const AUDIT_SOURCE = 'daily-recommendation-email'

/**
 * Tells whether new data arrived since a recommendation was started. A sync writes the same rows
 * again, so neither its counts nor `updatedAt` tell that. `today` is a stored day.
 */
export async function recommendationInputs(userId: string, today: Date): Promise<string> {
  const date = { gte: new Date(today.getTime() - 7 * DAY_MS) }
  const inputs = await Promise.all([
    prisma.wellness.findMany({
      where: { userId, date },
      orderBy: { date: 'asc' },
      // What we calculate or generate ourselves, and the bookkeeping of the sync
      omit: {
        ctl: true,
        atl: true,
        tsb: true,
        rawJson: true,
        history: true,
        lastSource: true,
        createdAt: true,
        updatedAt: true,
        aiAnalysis: true,
        aiAnalysisJson: true,
        aiAnalysisStatus: true,
        aiAnalyzedAt: true
      }
    }),
    prisma.workout.findMany({
      where: { userId, date, isDuplicate: false },
      orderBy: { id: 'asc' },
      select: { id: true, durationSec: true, rpe: true, sessionRpe: true, feel: true }
    }),
    prisma.plannedWorkout.findMany({
      where: { userId, date: { gte: today, lte: new Date(today.getTime() + 14 * DAY_MS) } },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        date: true,
        title: true,
        description: true,
        type: true,
        durationSec: true,
        tss: true,
        workIntensity: true,
        completed: true
      }
    }),
    // Illness, injury and holidays
    prisma.calendarNote.findMany({
      where: {
        userId,
        startDate: { lte: today },
        OR: [{ endDate: null }, { endDate: date }]
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        title: true,
        description: true,
        category: true,
        startDate: true,
        endDate: true
      }
    }),
    // Questions are generated; only what the athlete answered is new
    prisma.dailyCheckin
      .findMany({
        where: { userId, date },
        orderBy: { date: 'asc' },
        select: { date: true, questions: true, userNotes: true }
      })
      .then((checkins) =>
        checkins
          .map(({ questions, ...checkin }) => ({
            ...checkin,
            answers: ((questions ?? []) as any[]).filter((question) => question?.answer)
          }))
          .filter(({ answers, userNotes }) => answers.length > 0 || userNotes)
      )
  ])
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
}

/** Whether the daily email job made today's recommendation from the data that is still the latest. */
export async function isDailyEmailRecommendationCurrent(
  userId: string,
  today: Date
): Promise<boolean> {
  const run = await prisma.auditLog.findFirst({
    where: {
      userId,
      action: AUTO_RUN_ACTION,
      AND: [
        { metadata: { path: ['source'], equals: AUDIT_SOURCE } },
        { metadata: { path: ['day'], equals: today.toISOString().slice(0, 10) } }
      ]
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, metadata: true }
  })
  if (!run) return false

  const finished = await prisma.activityRecommendation.findFirst({
    where: { userId, date: today, status: 'COMPLETED', createdAt: { gte: run.createdAt } },
    select: { id: true }
  })
  const { inputs } = run.metadata as { inputs?: string }
  return !!finished && inputs === (await recommendationInputs(userId, today))
}
