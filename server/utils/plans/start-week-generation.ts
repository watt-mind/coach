import { formatDateUTC, getUserLocalDate, toStoredDay } from '../date'
import { prisma } from '../db'
import { quotaUsageOperations } from '../quotas/registry'
import { dispatchTask, listActiveTaskRuns, type TaskDispatchOptions } from '../task-dispatcher'
import { publishTaskRunStartedEvent } from '../task-run-events'
import { findActiveBlockJob } from './activation-allowance'

const TASK = 'generate-weekly-plan'
const PREVIEW_TAG = 'week-preview'

/** Calendar days as YYYY-MM-DD, both included. */
export type WeekDays = { start: string; end: string }

type PlanWeek = { id: string; planId: string; preview: boolean; startDate: Date; endDate: Date }

const datesTag = ({ start, end }: WeekDays) => `days:${start}..${end}`

function readDates(tags: string[]): WeekDays | null {
  for (const tag of tags) {
    const [, start, end] = /^days:(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(tag) ?? []
    if (start && end) return { start, end }
  }
  return null
}

const overlaps = (a: WeekDays, b: WeekDays) => a.start <= b.end && b.start <= a.end

export function shiftDay(day: string, days: number) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + days)
  return formatDateUTC(date)
}

/** The week that a day is in. Weeks start on Monday, as on the calendar. */
export function calendarWeekOf(day: string): WeekDays {
  const start = shiftDay(day, -((new Date(day).getUTCDay() + 6) % 7))
  return { start, end: shiftDay(start, 6) }
}

/** The days that the job plans for a request without a week of a plan. Seven are a calendar week. */
function requestedDays(startDate: Date, daysToPlan: number, timezone: string): WeekDays {
  // The job plans from today when it gets no readable date, and a week without a number of days.
  const isReadable = !Number.isNaN(startDate.getTime())
  const day = formatDateUTC(
    isReadable ? toStoredDay(startDate, timezone) : getUserLocalDate(timezone)
  )
  return Number.isFinite(daysToPlan) && daysToPlan !== 7
    ? { start: day, end: shiftDay(day, Math.max(1, Math.round(daysToPlan)) - 1) }
    : calendarWeekOf(day)
}

type WeekGenerationRequest = {
  userId: string
  requestedAt: string
  userInstructions?: string
  anchorWorkoutIds?: string[]
  /** Also keeps what the athlete accepts before the job runs, see `findKeptSessions`. */
  keepsAccepted?: boolean
} & ({ week: PlanWeek } | { startDate: Date; daysToPlan: number; timezone: string })

/** Starts the job that plans a week, for the pages and for the chat. */
export async function startWeekGeneration(
  request: WeekGenerationRequest,
  options: Pick<TaskDispatchOptions, 'concurrencyKey' | 'activeKey'> = {}
): Promise<{ id: string }> {
  const { userId, requestedAt, userInstructions, anchorWorkoutIds, keepsAccepted } = request
  const week = 'week' in request ? request.week : null
  const days =
    'week' in request
      ? { start: formatDateUTC(request.week.startDate), end: formatDateUTC(request.week.endDate) }
      : requestedDays(request.startDate, request.daysToPlan, request.timezone)

  const handle = await dispatchTask(
    TASK,
    {
      userId,
      startDate: 'week' in request ? request.week.startDate : request.startDate,
      daysToPlan: 'week' in request ? 7 : request.daysToPlan,
      ...(userInstructions && { userInstructions }),
      ...(week && {
        trainingWeekId: week.id,
        weekDays: days,
        planId: week.planId,
        preview: week.preview
      }),
      ...(anchorWorkoutIds && { anchorWorkoutIds }),
      ...(keepsAccepted && { keepsAccepted }),
      requestedAt
    },
    {
      ...options,
      tags: [`user:${userId}`, datesTag(days), ...(week?.preview ? [PREVIEW_TAG] : [])]
    }
  )
  try {
    await publishTaskRunStartedEvent(userId, TASK, handle)
  } catch (error) {
    // The job runs all the same.
    console.warn('[WeekGeneration] Announcing the started job failed:', error)
  }
  return handle
}

/** The weeks of the active plan that share a day with the range. */
export async function findPlanWeeks(userId: string, { start, end }: WeekDays) {
  const weeks = await prisma.trainingWeek.findMany({
    where: {
      block: { plan: { userId, status: 'ACTIVE', isTemplate: false } },
      // The weeks of older plans can start at a time of day.
      startDate: { lt: new Date(shiftDay(end, 1)) },
      endDate: { gte: new Date(start) }
    },
    orderBy: { startDate: 'asc' },
    select: {
      id: true,
      blockId: true,
      startDate: true,
      endDate: true,
      block: { select: { trainingPlanId: true } }
    }
  })
  return weeks.map(({ block, ...week }) => ({
    ...week,
    planId: block.trainingPlanId,
    start: formatDateUTC(week.startDate),
    end: formatDateUTC(week.endDate)
  }))
}

/**
 * The generated sessions that a week asked for in the chat keeps: accepted recommendations, and in
 * the weeks of a plan also those that belong to no plan, as on the plan page.
 */
export async function findKeptSessions(userId: string, days: WeekDays, planWeeks: WeekDays[]) {
  const sessions = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      managedBy: { not: 'USER' },
      date: { gte: new Date(days.start), lte: new Date(days.end) },
      OR: [
        { recommendations: { some: { userId, userAccepted: true } } },
        ...planWeeks.map(({ start, end }) => ({
          trainingWeekId: null,
          date: { gte: new Date(start), lte: new Date(end) }
        }))
      ]
    },
    select: { id: true }
  })
  return sessions.map(({ id }) => id)
}

/**
 * Whether a job that writes sessions on these days waits or runs: a week, the rest of the current
 * week, or the block of one of the plan weeks. Throws when that can't be read.
 */
export async function isGenerationRunning(
  userId: string,
  days: WeekDays,
  planWeeks: Array<WeekDays & { blockId: string }>,
  timezone: string
): Promise<boolean> {
  const [weekRuns, recalculations] = await Promise.all([
    listActiveTaskRuns(TASK, userId),
    listActiveTaskRuns('adapt-training-plan', userId)
  ])
  const writesHere = weekRuns.some(({ tags }) => {
    if (tags.includes(PREVIEW_TAG)) return false
    const dates = readDates(tags)
    // A job from before the tag does not tell its days.
    return !dates || overlaps(dates, days)
  })
  if (writesHere) return true

  const now = formatDateUTC(getUserLocalDate(timezone))
  const today = { start: now, end: now }
  if (recalculations.length > 0 && [days, ...planWeeks].some((week) => overlaps(week, today))) {
    return true
  }
  for (const blockId of new Set(planWeeks.map((week) => week.blockId))) {
    if (await findActiveBlockJob(userId, blockId)) return true
  }
  return false
}

/** Units of the allowance that running generations will take but have not logged yet. */
export async function countUnloggedGenerations(userId: string): Promise<number> {
  const runs = await listActiveTaskRuns(TASK, userId)
  if (runs.length === 0) return 0
  const since = Math.min(...runs.map((run) => new Date(run.startedAt).getTime()))
  const logged = await prisma.llmUsage.count({
    where: {
      userId,
      operation: { in: quotaUsageOperations('weekly_plan_generation') },
      success: true,
      counted: true,
      createdAt: { gte: new Date(since) }
    }
  })
  return Math.max(0, runs.length - logged)
}
