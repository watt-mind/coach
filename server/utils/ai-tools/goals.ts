import type { Event, Goal, Prisma } from '@prisma/client'
import { tool } from 'ai'
import { createError } from 'h3'
import { z } from 'zod/v3'
import { getGoalLiveMetric, resolveGoalCurrentValue } from '../../../shared/goal-current-value'
import { eventDays, movedEventEnd, type EventDates } from '../../../shared/event-dates'
import { NO_RACE_TYPE, RACE_TYPES, sportForRaceType } from '../../../shared/race-types'
import { buildToolIdempotencyKey, hashToolArgs, type ChatToolExecutionContext } from '../chat/turns'
import {
  buildInvalidCalendarDateResult,
  formatDateUTC,
  formatStoredDay,
  getUserLocalDate,
  parseCalendarDate
} from '../date'
import { prisma } from '../db'
import {
  describeEventDates,
  isRacing,
  notEndedEventWhere,
  parseEventEndDate,
  parseEventStartTime
} from '../event-schedule'
import { createEventForUser, updateEventForUser } from '../event-service'
import { eventDeadlineTest, loadEventWithDeadlines } from '../goal-deadlines'
import { loadGoalProfile, loadGoalWeek } from '../goal-live-values'
import { createGoalForUser, updateGoalForUser } from '../goal-service'
import { assertSameTitle, SHOWN_TITLE } from './shown-title'
import { refuseWrite } from './write-refusal'

/** The metrics of the goal form, so that the page and the progress of the goal know them. */
const GOAL_METRICS = [
  'weight_kg',
  'FTP (Watts)',
  'VO2 Max',
  '5k Pace (min/km)',
  '10k Pace (min/km)',
  'Max Heart Rate',
  'Hours',
  'Workouts',
  'TSS'
] as const

const METRICS_BY_TYPE: Record<string, readonly string[]> = {
  BODY_COMPOSITION: ['weight_kg'],
  PERFORMANCE: GOAL_METRICS.slice(1, 6),
  CONSISTENCY: GOAL_METRICS.slice(6)
}

const day = () => z.string().describe('YYYY-MM-DD')
const raceDetails = {
  race_type: z
    .enum([NO_RACE_TYPE, ...RACE_TYPES])
    .optional()
    .describe(
      'Kind of race. "Other" is for a camp, a holiday or another event: without a priority it is no race, and training goes on during it.'
    ),
  distance_km: z.number().positive().optional(),
  elevation_m: z.number().int().min(0).optional().describe('Climbing in meters'),
  expected_hours: z
    .number()
    .positive()
    .optional()
    .describe('Expected finish time in decimal hours: 2:45 h is 2.75'),
  terrain: z.string().optional()
}
const priority = z
  .enum(['A', 'B', 'C'])
  .describe('Only for a race. A is the main one of the season')
const startTime = z.string().describe('Local start time as HH:MM')

type RaceDetails = { [field in keyof typeof raceDetails]?: z.infer<(typeof raceDetails)[field]> }

const raceFields = (args: RaceDetails) => ({
  ...(args.race_type && {
    type: sportForRaceType(args.race_type) ?? NO_RACE_TYPE,
    subType: args.race_type
  }),
  distance: args.distance_km,
  elevation: args.elevation_m,
  expectedDuration: args.expected_hours,
  terrain: args.terrain
})

const describeEvent = (event: Event) => ({
  event_id: event.id,
  title: event.title,
  date: formatDateUTC(event.date),
  end_date: event.endDate && formatDateUTC(event.endDate),
  start_time: event.startTime,
  priority: event.priority,
  is_race: isRacing(event),
  sport: event.type,
  race_type: event.subType,
  distance_km: event.distance,
  elevation_m: event.elevation,
  expected_hours: event.expectedDuration,
  terrain: event.terrain,
  location: event.location,
  description: event.description
})

const describeSavedEvent = (event: Event) => ({
  event: describeEvent(event),
  ...(event.syncStatus === 'PENDING' && {
    sync_note: 'Saved in Coach Watts. It has not reached Intervals.icu yet and is sent again later.'
  })
})

const contextOf = (options: { context?: unknown } | undefined) =>
  (options?.context || {}) as Partial<ChatToolExecutionContext>

/** The ID of a new record. A repeated turn gets the same one, and with it the record it has saved. */
function newRecordId(options: { context?: unknown } | undefined, toolName: string, args: unknown) {
  const { lineageId } = contextOf(options)
  if (!lineageId) return undefined
  const hash = hashToolArgs(buildToolIdempotencyKey(lineageId, toolName, hashToolArgs(args)))
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** Runs a change. What the services refuse was not saved, and their message says why. */
async function save<T extends object>(run: () => Promise<T>) {
  try {
    return { success: true, ...(await run()) }
  } catch (error: any) {
    const failure = { success: false, error: error?.message || 'Saving failed.' }
    if (!(error?.statusCode < 500)) return failure
    const existing_events = error.data?.existing_events
    return refuseWrite({ ...failure, ...(existing_events && { existing_events }) })
  }
}

const refuse = (error: string) => refuseWrite({ success: false, error })

const invalidDay = (args: Record<string, unknown>, ...fields: string[]) => {
  const field = fields.find((name) => args[name] && !parseCalendarDate(String(args[name])))
  return field && refuseWrite(buildInvalidCalendarDateResult(field, String(args[field]), args))
}

/** Models fill fields that they do not mean to change with an empty text, which must clear nothing. */
const withoutBlanks = <T extends object>(change: T) =>
  Object.fromEntries(
    Object.entries(change).filter(([, value]) => typeof value !== 'string' || value.trim())
  ) as T

const ALLOW_SAME_DAY =
  'Only after this tool named another event on these days and the athlete said that both are right.'

type EventReader = Pick<Prisma.TransactionClient, 'event'>

const INVALID_START_TIME = 'Enter the start time as HH:MM, for example 07:30. Nothing was saved.'

export const goalTools = (userId: string, timezone: string) => {
  const describeSavedGoal = (goal: Goal) => ({
    goal_id: goal.id,
    title: goal.title,
    target_value: goal.targetValue,
    target_date: goal.targetDate && formatStoredDay(goal.targetDate, timezone),
    priority: goal.priority
  })

  /**
   * Refuses days on which there is another event, often an imported one that a new entry would
   * double. `own` is the event itself, whose days now are no news to the athlete.
   */
  const assertDaysFree = async (
    db: EventReader,
    days: EventDates,
    isConfirmed: boolean | undefined,
    own: { id?: string } & Partial<EventDates>
  ) => {
    if (isConfirmed) return
    const wanted = eventDays(days)
    const known = new Set(own.date ? eventDays({ ...own, date: own.date }) : [])
    const others = await db.event.findMany({
      where: {
        userId,
        ...notEndedEventWhere(new Date(wanted[0]!)),
        // Some events are stored at noon of their day.
        date: { lt: new Date(new Date(wanted.at(-1)!).getTime() + 24 * 60 * 60 * 1000) },
        ...(own.id && { id: { not: own.id } })
      },
      orderBy: { date: 'asc' }
    })
    const found = others.filter((event) => !eventDays(event).some((date) => known.has(date)))
    if (found.length === 0) return
    const names = found.map((event) => `"${event.title}" (${describeEventDates(event)})`)
    throw createError({
      statusCode: 409,
      message: `There is already an event on these days: ${names.join(', ')}. Nothing was saved. If it is the same one, use that event. Otherwise ask the athlete whether both should be there, and only then call the tool again with allow_same_day.`,
      data: { existing_events: found.map(describeEvent) }
    })
  }

  return {
    get_goals_and_events: tool({
      description:
        'List the goals and the events (races, camps, holidays) that the athlete tracks in Coach Watts, with the IDs that the goal and event tools need.',
      inputSchema: z.object({
        include_past: z
          .boolean()
          .optional()
          .describe('Also events that are over and goals that have ended')
      }),
      execute: async ({ include_past }) => {
        const [goals, events] = await Promise.all([
          prisma.goal.findMany({
            where: { userId, ...(!include_past && { status: 'ACTIVE' }) },
            include: { events: { where: { userId }, select: { id: true } } },
            orderBy: { createdAt: 'desc' },
            take: 50
          }),
          prisma.event.findMany({
            where: {
              userId,
              ...(!include_past && notEndedEventWhere(getUserLocalDate(timezone)))
            },
            orderBy: { date: include_past ? 'desc' : 'asc' },
            take: 50
          })
        ])
        const [profile, week] = await Promise.all([
          loadGoalProfile(userId),
          loadGoalWeek(userId, goals, timezone)
        ])
        return {
          goals: goals.map((goal) => ({
            goal_id: goal.id,
            title: goal.title,
            description: goal.description,
            type: goal.type,
            status: goal.status,
            priority: goal.priority,
            metric: goal.metric,
            start_value: goal.startValue,
            current_value: resolveGoalCurrentValue(goal, { ...profile, week }),
            target_value: goal.targetValue,
            target_date: goal.targetDate && formatStoredDay(goal.targetDate, timezone),
            event_ids: goal.events.map(({ id }) => id)
          })),
          events: events.map(describeEvent)
        }
      }
    }),

    create_goal: tool({
      description:
        'Save a goal that the athlete wants to track on the Goals page: a weight, a performance value, a weekly habit, or a race. Not for preferences or wishes to remember, which belong to remember_memory.',
      inputSchema: z
        .object({
          title: z.string().trim().min(1),
          type: z
            .enum(['BODY_COMPOSITION', 'PERFORMANCE', 'CONSISTENCY', 'EVENT'])
            .describe('EVENT for a goal about races, which needs event_ids'),
          metric: z
            .enum(GOAL_METRICS)
            .optional()
            .describe(
              'What target_value counts. Needed for PERFORMANCE, and for CONSISTENCY, which counts Hours, Workouts or TSS of a week.'
            ),
          target_value: z
            .number()
            .optional()
            .describe('Weights always in kg, paces in decimal minutes: 4:30 min/km is 4.5'),
          current_value: z
            .number()
            .optional()
            .describe('Where the athlete starts from. Weight and FTP are filled in by themselves.'),
          target_date: day().optional().describe('Deadline as YYYY-MM-DD. Not for an EVENT goal.'),
          event_ids: z
            .array(z.string())
            .optional()
            .describe('Races of the goal, from get_goals_and_events or create_event'),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
          description: z.string().optional()
        })
        .strict(),
      needsApproval: async () => true,
      execute: async (args, options) => {
        const invalid = invalidDay(args, 'target_date')
        if (invalid) return invalid
        const { type, title, event_ids } = args
        if (type === 'EVENT') {
          if (!event_ids?.length) {
            return refuse(
              'A goal about a race needs the race in event_ids. Nothing was saved. Create the event with create_event first, or find it with get_goals_and_events.'
            )
          }
          if (args.target_date) {
            return refuse(
              'The deadline of a race goal is the day of its race. Nothing was saved. Leave target_date out.'
            )
          }
        }
        const metric = args.metric ?? (type === 'BODY_COMPOSITION' ? 'weight_kg' : undefined)
        const metrics = METRICS_BY_TYPE[type]
        if (metrics && (!metric || !metrics.includes(metric))) {
          return refuse(
            `A goal of type ${type} needs one of these metrics: ${metrics.join(', ')}. Nothing was saved.`
          )
        }

        return save(async () => {
          const liveMetric = getGoalLiveMetric({ type, metric, title })
          const startValue =
            (liveMetric && type !== 'EVENT' && (await loadGoalProfile(userId))[liveMetric]) ||
            args.current_value
          const { goal } = await createGoalForUser(userId, {
            id: newRecordId(options, 'create_goal', args),
            type,
            title,
            metric,
            targetValue: args.target_value,
            startValue,
            targetDate: args.target_date,
            eventIds: event_ids,
            priority: args.priority ?? 'MEDIUM',
            description: args.description,
            aiContext: `Type: ${type}. Goal: ${title}.`
          })
          return { message: 'The goal is saved.', goal: { goal_id: goal.id, title: goal.title } }
        })
      }
    }),

    update_goal: tool({
      description:
        'Change the name, target, deadline or priority of a saved goal. The day of a race is changed with update_event, and the deadline of its goals follows.',
      inputSchema: z
        .object({
          goal_id: z.string().describe('From get_goals_and_events'),
          goal_title: z.string().describe(`Its title now, shown to the athlete: ${SHOWN_TITLE}`),
          title: z.string().trim().min(1).optional().describe('New title'),
          target_value: z
            .number()
            .optional()
            .describe(
              'New target, in the metric of the goal. Weights in kg, paces in decimal minutes: 4:30 min/km is 4.5'
            ),
          target_date: day()
            .nullable()
            .optional()
            .describe('New deadline as YYYY-MM-DD. null removes it.'),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
          description: z.string().nullable().optional()
        })
        .strict(),
      needsApproval: async () => true,
      execute: async ({ goal_id, goal_title, ...given }, options) => {
        const change = withoutBlanks(given)
        const invalid = invalidDay(change, 'target_date')
        if (invalid) return invalid
        if (Object.values(change).every((value) => value === undefined)) {
          return refuse('No change given. Nothing was saved.')
        }
        const goal = await prisma.goal.findFirst({
          where: { id: goal_id, userId },
          include: { events: { where: { userId }, select: { date: true, endDate: true } } }
        })
        if (!goal) return refuse('Goal not found. Nothing was saved.')
        const refusal = contextOf(options).refuseIfChanged?.(goal)
        if (refusal) return refuseWrite(refusal)
        const followsRace =
          goal.type === 'EVENT' || eventDeadlineTest(goal.events, timezone)(goal.targetDate)
        if (change.target_date !== undefined && goal.events.length > 0 && followsRace) {
          return refuse(
            'The deadline of this goal follows its race. Nothing was saved. Move the race with update_event instead.'
          )
        }

        return save(async () => {
          assertSameTitle(goal.title, goal_title)
          const { goal: saved } = await updateGoalForUser(
            userId,
            goal_id,
            {
              title: change.title,
              targetValue: change.target_value,
              targetDate: change.target_date,
              priority: change.priority,
              description: change.description,
              ...(change.title && {
                aiContext: goal.aiContext?.replace(
                  `Goal: ${goal.title}.`,
                  () => `Goal: ${change.title}.`
                )
              })
            },
            goal.updatedAt
          )
          return { message: 'The goal is changed.', goal: describeSavedGoal(saved) }
        })
      }
    }),

    create_event: tool({
      description:
        'Save a race or another event, such as a camp, on the Events page and in the calendar. Planned sessions on the days of a race are cleared as on the page. An event without race_type and priority is no race and keeps them.',
      inputSchema: z
        .object({
          title: z.string().trim().min(1),
          date: day().describe('First day as YYYY-MM-DD. Resolve relative words before approval.'),
          end_date: day()
            .optional()
            .describe('Last day as YYYY-MM-DD, only for an event over several days'),
          start_time: startTime.optional(),
          priority: priority.optional(),
          ...raceDetails,
          location: z.string().optional(),
          description: z.string().optional(),
          goal_ids: z.array(z.string()).optional().describe('Saved goals that this event is for'),
          allow_same_day: z.boolean().optional().describe(ALLOW_SAME_DAY)
        })
        .strict(),
      needsApproval: async () => true,
      execute: async (args, options) => {
        const invalid = invalidDay(args, 'date', 'end_date')
        if (invalid) return invalid
        const time = args.start_time && parseEventStartTime(args.start_time)
        if (time === null) return refuse(INVALID_START_TIME)
        const id = newRecordId(options, 'create_event', args)
        // A race can go without a type that fits, but not without a priority as well.
        const race_type = args.race_type ?? (args.priority ? undefined : NO_RACE_TYPE)

        return save(async () => {
          const date = parseCalendarDate(args.date)!
          const endDate = parseEventEndDate(date, args.end_date && parseCalendarDate(args.end_date))
          const check = (db: EventReader) =>
            assertDaysFree(db, { date, endDate }, args.allow_same_day, { id })
          const event = await createEventForUser(
            userId,
            {
              title: args.title,
              date,
              endDate,
              startTime: time || undefined,
              // As the form of the page starts a race
              priority: args.priority ?? (race_type && race_type !== NO_RACE_TYPE ? 'B' : null),
              ...raceFields({ ...args, race_type }),
              location: args.location,
              description: args.description,
              goalIds: args.goal_ids
            },
            id,
            check
          )
          return { message: 'The event is saved.', ...describeSavedEvent(event) }
        })
      }
    }),

    update_event: tool({
      description:
        'Move a saved race or event to another day, or change its name, target time or other details. Only the fields you pass are changed. Goals, plan and calendar follow.',
      inputSchema: z
        .object({
          event_id: z.string().describe('From get_goals_and_events'),
          event_title: z.string().describe(`Its title now, shown to the athlete: ${SHOWN_TITLE}`),
          title: z.string().trim().min(1).optional().describe('New title'),
          date: day()
            .optional()
            .describe('New first day as YYYY-MM-DD. An event over several days keeps its length.'),
          end_date: day()
            .nullable()
            .optional()
            .describe('New last day as YYYY-MM-DD. null makes it an event of one day.'),
          start_time: startTime.optional(),
          priority: priority.nullable().optional(),
          ...raceDetails,
          location: z.string().optional(),
          description: z.string().optional(),
          allow_same_day: z.boolean().optional().describe(ALLOW_SAME_DAY)
        })
        .strict(),
      needsApproval: async () => true,
      execute: async ({ event_id, event_title, allow_same_day, ...given }, options) => {
        const change = withoutBlanks(given)
        const invalid = invalidDay(change, 'date', 'end_date')
        if (invalid) return invalid
        if (Object.values(change).every((value) => value === undefined)) {
          return refuse('No change given. Nothing was saved.')
        }
        const time = change.start_time && parseEventStartTime(change.start_time)
        if (time === null) return refuse(INVALID_START_TIME)
        const date = change.date ? parseCalendarDate(change.date)! : undefined
        /** Also runs under the lock of the change, where nothing can change any more. */
        const readChecked = async (db: EventReader) => {
          const event = await loadEventWithDeadlines(db, userId, event_id)
          if (!event) {
            throw createError({ statusCode: 404, message: 'Event not found. Nothing was saved.' })
          }
          const refusal = contextOf(options).refuseIfChanged?.(event)
          if (refusal) throw createError({ statusCode: 409, message: refusal.error })
          assertSameTitle(event.title, event_title)
          if (date || change.end_date !== undefined) {
            const first = date ?? event.date
            const endDate =
              change.end_date === undefined
                ? movedEventEnd(event, first)
                : parseEventEndDate(first, change.end_date && parseCalendarDate(change.end_date))
            await assertDaysFree(db, { date: first, endDate }, allow_same_day, event)
          }
          return event
        }

        return save(async () => {
          const event = await readChecked(prisma)
          const lastDay = change.end_date && parseCalendarDate(change.end_date)
          const fields = {
            title: change.title,
            date,
            endDate:
              change.end_date === undefined
                ? undefined
                : parseEventEndDate(date ?? event.date, lastDay),
            startTime: time,
            priority: change.priority,
            ...raceFields(change),
            location: change.location,
            description: change.description
          }
          const updated = await updateEventForUser(
            userId,
            event_id,
            Object.fromEntries(
              Object.entries(fields).filter(([, value]) => value !== undefined)
            ) as typeof fields,
            event.updatedAt,
            { check: readChecked }
          )
          return { message: 'The event is changed.', ...describeSavedEvent(updated) }
        })
      }
    })
  }
}
