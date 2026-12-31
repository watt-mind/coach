import { tool } from 'ai'
import { z } from 'zod/v3'
import {
  buildInvalidCalendarDateResult,
  formatDateUTC,
  formatUserDate,
  getUserLocalDate,
  parseCalendarDate
} from '../date'
import { prisma } from '../db'
import {
  calendarWeekOf,
  countUnloggedGenerations,
  findKeptSessions,
  findPlanWeeks,
  isGenerationRunning,
  startWeekGeneration
} from '../plans/start-week-generation'
import { isCeilingError } from '../quotas/cost-ceiling'
import { checkQuota, isQuotaExceededError } from '../quotas/engine'
import {
  getTaskRun,
  getTaskRunOutcome,
  listTaskRunsForUser,
  wasTaskRunCanceled,
  type TaskRunRecord
} from '../task-dispatcher'
import { STRUCTURE_GENERATION_RUN_STALE_AFTER_MS } from '../workout-ai-timeouts'
import { refuseWrite } from './write-refusal'

const generateWeekSchema = z.object({
  start_date: z.string().describe('First day of the week, YYYY-MM-DD'),
  end_date: z.string().describe('Last day of the same week, YYYY-MM-DD'),
  instructions: z
    .string()
    .max(2000)
    .optional()
    .describe(
      "The athlete's wishes for this week in their own words: days or times they can or cannot train, tiredness, sports, hours, lighter or harder. Leave it out when they have none."
    )
})
type GenerateWeekArgs = z.infer<typeof generateWeekSchema>

/** A week that can be generated now, or the refusal that tells why it can't. */
async function prepareWeek(userId: string, timezone: string, args: GenerateWeekArgs) {
  const refuse = (error: string, details: object = {}) => ({
    refusal: refuseWrite({ success: false, ...details, error: `${error} Nothing was changed.` })
  })
  const start = parseCalendarDate(args.start_date)
  const end = parseCalendarDate(args.end_date)
  if (!start || !end) {
    const field = start ? 'end_date' : 'start_date'
    return { refusal: refuseWrite(buildInvalidCalendarDateResult(field, args[field], args)) }
  }

  const days = { start: args.start_date, end: args.end_date }
  const monday = calendarWeekOf(days.start)
  const planWeeks = await findPlanWeeks(userId, monday)
  const week = planWeeks.find((entry) => entry.start === days.start && entry.end === days.end)
  if (!week && (days.start !== monday.start || days.end !== monday.end)) {
    const weeks = [monday, ...planWeeks].map((entry) => `${entry.start} to ${entry.end}`)
    return refuse(
      `One call generates exactly one whole week. Call it again with the dates of one of these: ${[...new Set(weeks)].join(', ')}. For more weeks, make one call for each.`
    )
  }
  if (days.end < formatDateUTC(getUserLocalDate(timezone))) {
    return refuse('This week is over.')
  }

  const overlapping = week ? [week] : planWeeks
  let isRunning
  try {
    isRunning = await isGenerationRunning(userId, days, overlapping, timezone)
  } catch (error) {
    console.error('[WeekGeneration] Reading the running jobs failed:', error)
    return refuse(
      'It could not be checked whether these days are being generated already. Try again in a minute.'
    )
  }
  if (isRunning) {
    return refuse(
      `Training between ${days.start} and ${days.end} is already being generated, so no second generation was started. The sessions appear on the calendar when it is done.`,
      { already_running: true }
    )
  }
  const reserved = await countUnloggedGenerations(userId)
  try {
    await checkQuota(userId, 'weekly_plan_generation', { reserved })
  } catch (error: any) {
    if (!isQuotaExceededError(error)) throw error
    if (isCeilingError(error)) return refuse(error.message, { quota_exceeded: true })
    // Thrown after an approval, it would end the turn as if the allowance of the chat were used up.
    const { limit, window, resetsAt, requiredTier } = error.data ?? {}
    return refuse(
      [
        `The athlete's allowance for generated training weeks is used up${limit ? ` (${limit} in ${window})` : ''}.`,
        resetsAt && `It refills on ${formatUserDate(new Date(resetsAt), timezone)}.`,
        requiredTier && `The ${requiredTier} plan allows more.`
      ]
        .filter(Boolean)
        .join(' '),
      { quota_exceeded: true }
    )
  }
  return { days, week, planWeeks: overlapping }
}

/** Why a job that ended saved no sessions, by the reason it returned. */
const NOTHING_SAVED: Record<string, string> = {
  QUOTA_EXCEEDED: 'The allowance for generated weeks is used up. The calendar was left as it was.',
  NO_WORKOUTS_GENERATED: 'No usable week came out. The calendar was left as it was.',
  NO_DAYS_LEFT: 'The week had no days left to plan. The calendar was left as it was.',
  PLAN_ENDED: 'The training plan of this week has ended. The calendar was left as it was.',
  PLAN_CHANGED:
    'The training plan was changed after the week was requested. The calendar was left as it was.',
  SUPERSEDED: 'A newer generation of the same days took its place.'
}

function describeWeekRun(run: TaskRunRecord) {
  const [, start_date, end_date] =
    /^days:(.+)\.\.(.+)$/.exec(run.tags.find((tag) => tag.startsWith('days:')) ?? '') ?? []
  const about = {
    id: run.id,
    kind: 'week',
    ...(start_date && { start_date, end_date }),
    started_at: run.startedAt
  }
  const outcome = getTaskRunOutcome(run.status)
  if (outcome !== 'completed') return { ...about, status: outcome }

  const output = run.output as
    { success?: boolean; reason?: string; workoutCount?: number | null } | null | undefined
  if (output?.success === false) {
    return {
      ...about,
      status: 'saved_nothing',
      reason: NOTHING_SAVED[output.reason ?? ''] ?? 'The calendar was left as it was.'
    }
  }
  if (!output) return { ...about, status: 'unknown' }
  return { ...about, status: 'completed', workout_count: output.workoutCount ?? undefined }
}

const STEP_STATUS: Record<string, string> = {
  COMPLETED: 'completed',
  FAILED: 'failed',
  // Both gave way to a newer change of the same workout.
  STALE: 'superseded',
  SUPERSEDED: 'superseded'
}

async function readStepRuns(userId: string, ids?: string[]) {
  const runs = await prisma.workoutStructureGenerationRun.findMany({
    where: {
      userId,
      ...(ids
        ? { OR: [{ id: { in: ids } }, { triggerRunId: { in: ids } }] }
        : { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } })
    },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: {
      id: true,
      triggerRunId: true,
      status: true,
      mode: true,
      error: true,
      startedAt: true,
      createdAt: true,
      plannedWorkout: { select: { id: true, title: true, date: true } }
    }
  })
  return runs.map((run) => {
    const hasTimedOut =
      Date.now() - (run.startedAt ?? run.createdAt).getTime() >
      STRUCTURE_GENERATION_RUN_STALE_AFTER_MS
    const status = STEP_STATUS[run.status] ?? (hasTimedOut ? 'failed' : 'running')
    return {
      ids: [run.id, run.triggerRunId],
      job: {
        id: run.id,
        kind: run.mode === 'adjust' ? 'adjustment' : 'steps',
        workout_id: run.plannedWorkout.id,
        workout_title: run.plannedWorkout.title,
        workout_date: formatDateUTC(run.plannedWorkout.date),
        started_at: run.createdAt.toISOString(),
        status,
        ...(status === 'failed' && { reason: run.error ?? 'It took too long and was ended.' })
      }
    }
  })
}

const RECENT_WEEK_RUNS = 5

/** A list of runs can come without their results. */
async function readWeekRuns(userId: string) {
  const runs = await listTaskRunsForUser(userId, 100)
  const recent = runs
    .filter((run) => run.taskIdentifier === 'generate-weekly-plan')
    .slice(0, RECENT_WEEK_RUNS)
  return Promise.all(
    recent.map(async (run) =>
      describeWeekRun(run.output === undefined ? ((await getTaskRun(run.id)) ?? run) : run)
    )
  )
}

async function readWeekRun(userId: string, id: string) {
  const run = await getTaskRun(id)
  if (run?.tags.includes(`user:${userId}`) && run.taskIdentifier === 'generate-weekly-plan') {
    return describeWeekRun(run)
  }
  const isCanceled = !run && (await wasTaskRunCanceled(id, userId))
  return { id, status: isCanceled ? 'cancelled' : 'not_found' }
}

export const weekGenerationTools = (userId: string, timezone: string) => {
  // What a call was refused for before it could ask the athlete. It must not run after that.
  const refusedCalls = new Map<string, () => unknown>()

  return {
    generate_training_week: tool({
      description:
        'Generate the training of one whole week, or generate it again: "plan my week", "make this week lighter", "redo next week". It follows the training plan, recent load, availability, races and rest rules. Coach-generated sessions of that week that the athlete has not edited are replaced; their own, edited, completed and past sessions and accepted recommendations stay, and in a week of the training plan also generated sessions outside the plan. Runs in the background. For several weeks, call it once per week.',
      inputSchema: generateWeekSchema,
      // A week that can't be generated is refused at once, without asking the athlete first.
      needsApproval: async (args?: GenerateWeekArgs, options?: { toolCallId: string }) => {
        if (!args || !options) return true
        try {
          const prepared = await prepareWeek(userId, timezone, args)
          if (!('refusal' in prepared)) return true
          refusedCalls.set(options.toolCallId, () => prepared.refusal)
        } catch (error) {
          refusedCalls.set(options.toolCallId, () => {
            throw error
          })
        }
        return false
      },
      execute: async (args, options): Promise<any> => {
        const refused = refusedCalls.get(options?.toolCallId)
        if (refused) return refused()

        const prepared = await prepareWeek(userId, timezone, args)
        if ('refusal' in prepared) return prepared.refusal
        const { days, week, planWeeks } = prepared
        try {
          const request = {
            userId,
            requestedAt: new Date().toISOString(),
            userInstructions: args.instructions?.trim() || undefined,
            anchorWorkoutIds: await findKeptSessions(userId, days, planWeeks),
            keepsAccepted: true
          }
          const run = await startWeekGeneration(
            week
              ? { ...request, week: { ...week, preview: false } }
              : { ...request, startDate: new Date(days.start), daysToPlan: 7, timezone },
            // Two requests at once don't see each other's job yet.
            { concurrencyKey: userId, activeKey: `chat:${userId}:${days.start}` }
          )
          return {
            success: true,
            status: 'generating',
            start_date: days.start,
            end_date: days.end,
            run_id: run.id,
            message: `The training from ${days.start} to ${days.end} is being generated. It is not finished yet: the sessions appear on the calendar in a few minutes. Generated sessions of these days are replaced; your own, edited and completed ones and recommendations you accepted stay. In a week of your training plan, generated sessions outside the plan stay too.`
          }
        } catch (error) {
          console.error('[WeekGeneration] Starting the job failed:', error)
          return {
            success: false,
            error: 'The generation of this week could not be started. Nothing was changed.'
          }
        }
      }
    }),

    get_generation_status: tool({
      description:
        'Tell whether generated weeks and generated or adjusted workout steps are finished, still running, failed or saved nothing. Use it when the athlete asks if everything is done, and before saying that a generation finished. Without IDs it returns the latest ones.',
      inputSchema: z.object({
        run_ids: z
          .array(z.string())
          .min(1)
          .max(20)
          .optional()
          .describe('run_id or generation_run_id values that tools returned')
      }),
      execute: async ({ run_ids }) => {
        const steps = await readStepRuns(userId, run_ids)
        const known = new Set(steps.flatMap((step) => step.ids))
        const weeks = run_ids
          ? await Promise.all(
              [...new Set(run_ids)]
                .filter((id) => !known.has(id))
                .map((id) => readWeekRun(userId, id))
            )
          : await readWeekRuns(userId)
        const generations = [...weeks, ...steps.map((step) => step.job)]
        return {
          count: generations.length,
          generations,
          ...(generations.some(({ status }) => status === 'not_found' || status === 'unknown') && {
            note: 'The record of some runs is gone. Read the planned workouts to see what is on the calendar.'
          })
        }
      }
    })
  }
}
