import type { Prisma } from '@prisma/client'
import { v5 as uuidv5 } from 'uuid'
import { findRaceIds, isAthleteRace } from '../planned-sessions'
import {
  architectWorkoutWrite,
  athletesLibrarySession,
  changedSessionFields
} from './architect-workout'
import type { ArchitectWorkout } from './architect-workout'
import { planRevision } from './plan-revision'
import { planWeekday, templateWorkoutDate } from './template-dates'
import { recalculateUpcomingWeeks } from './week-targets'

type SentWorkout = ArchitectWorkout & { id?: string; dayIndex: number }
type SentWeek = {
  id?: string
  weekNumber: number
  volumeTargetMinutes: number
  tssTarget: number
  isRecovery?: boolean
  focus?: string | null
  workouts: SentWorkout[]
}
type SentBlock = {
  id?: string
  name: string
  type: string
  primaryFocus: string
  durationWeeks: number
  order: number
  weeks: SentWeek[]
}

/** `newId` is the database id of an item that the editor knows by a temporary one. */
type StableIds = { id?: string; tempId?: string; newId?: string }
type WeekOf<B extends SentBlock> = B['weeks'][number]
type StableBlock<B extends SentBlock = SentBlock> = Omit<B, 'weeks'> &
  StableIds & {
    weeks: Array<
      Omit<WeekOf<B>, 'workouts'> &
        StableIds & { workouts: Array<WeekOf<B>['workouts'][number] & StableIds> }
    >
  }

export const isPersistedId = (id?: string) => Boolean(id && !id.startsWith('temp-'))

/**
 * Derives the database ids of new items from their temporary ones. When the answer to a save gets
 * lost, the editor sends the same temporary ids again, and they lead to the rows that exist by then.
 */
export function withStableIds<B extends SentBlock>(planId: string, blocks: B[]): StableBlock<B>[] {
  // Older pages could give two items created in the same millisecond one id.
  const uses = new Map<string, number>()
  const stable = (kind: string, id?: string): StableIds => {
    if (!id || isPersistedId(id)) return { id }
    const key = JSON.stringify([planId, kind, id])
    const use = uses.get(key) ?? 0
    uses.set(key, use + 1)
    const name = JSON.stringify(['plan-architect', planId, kind, id, use])
    return { id: undefined, tempId: id, newId: uuidv5(name, uuidv5.URL) }
  }
  return blocks.map((block) => ({
    ...block,
    ...stable('block', block.id),
    weeks: block.weeks.map((week) => ({
      ...week,
      ...stable('week', week.id),
      workouts: week.workouts.map((workout) => ({ ...workout, ...stable('workout', workout.id) }))
    }))
  })) as StableBlock<B>[]
}

/** Gives new items that this version of the plan already has their id. Others have none. */
export function assignStoredIds<B extends SentBlock>(plan: any, blocks: StableBlock<B>[]) {
  const weeks: any[] = plan.blocks.flatMap((block: any) => block.weeks)
  const storedIds = new Set<string>(
    [...plan.blocks, ...weeks, ...weeks.flatMap((week) => week.workouts)].map((row) => row.id)
  )
  /** Temporary id -> database id, so that the editor can keep referring to new rows */
  const idMap: Record<string, string> = {}
  const withId = <T extends StableIds>(item: T): T => {
    if (item.id || !item.newId || !storedIds.has(item.newId)) return item
    idMap[item.tempId!] = item.newId
    return { ...item, id: item.newId }
  }
  const assigned = blocks.map((block) => ({
    ...withId(block),
    weeks: block.weeks.map((week) => ({ ...withId(week), workouts: week.workouts.map(withId) }))
  }))
  return { blocks: assigned, idMap }
}

/** Whether the request leaves out a block, week or workout that this version of the plan has. */
export function removesStoredItems(plan: any, blocks: StableBlock[]) {
  const ids = (blocks: any[]): string[] =>
    blocks.flatMap((block) => [
      block.id,
      ...block.weeks.flatMap((week: any) => [
        week.id,
        ...week.workouts.map((workout: any) => workout.id)
      ])
    ])
  const sent = new Set(ids(blocks))
  return ids(plan.blocks).some((id) => !sent.has(id))
}

/** Whether the request leaves out a workout that this version of the plan has. */
export function leavesOutWorkouts(plan: any, blocks: StableBlock[]) {
  const ids = (blocks: any[]): string[] =>
    blocks.flatMap((block) =>
      block.weeks.flatMap((week: any) => week.workouts.map((workout: any) => workout.id))
    )
  const sent = new Set(ids(blocks))
  return ids(plan.blocks).some((id) => !sent.has(id))
}

/**
 * The blocks of a request for a plan on the calendar, together with the stored workouts it leaves
 * out of weeks that stay. Only what the athlete removed (`removedIds`) goes: another workout can be
 * missing because its new week was removed before the save.
 */
export function withLeftOutWorkouts<B extends StableBlock>(
  plan: any,
  blocks: B[],
  removedIds: Set<string>
): B[] {
  const sentIds = new Set(
    blocks.flatMap((block) => block.weeks.flatMap((week) => week.workouts.map(({ id }) => id)))
  )
  const leftOut = new Map<string, any[]>(
    plan.blocks.flatMap((block: any) =>
      block.weeks.map((week: any) => [
        week.id,
        week.workouts.filter(({ id }: any) => !sentIds.has(id) && !removedIds.has(id))
      ])
    )
  )
  return blocks.map((block) => ({
    ...block,
    weeks: block.weeks.map((week) => {
      const workouts = (leftOut.get(week.id ?? '') ?? []).map(
        ({ id, weekIndex, title, description, type, durationSec, tss, category, ...stored }) => ({
          id,
          weekIndex,
          title,
          description,
          type,
          durationSec,
          tss,
          category,
          dayIndex: planWeekday(plan, stored as any)
        })
      )
      return workouts.length ? { ...week, workouts: [...week.workouts, ...workouts] } : week
    })
  })) as B[]
}

/** By week id, what the recovery rhythm made of the weeks that a save sent. */
export type AdjustedWeeks = Record<
  string,
  { isRecovery: boolean; volumeTargetMinutes: number; tssTarget: number }
>

/** The weeks with another recovery status than the editor knows. It cannot change the status. */
export function weeksWithOtherStatus(plan: any, blocks: StableBlock[]): AdjustedWeeks {
  const stored = new Map<string, any>(
    plan.blocks.flatMap((block: any) => block.weeks.map((week: any) => [week.id, week]))
  )
  return Object.fromEntries(
    blocks.flatMap((block) =>
      block.weeks.flatMap(({ id, isRecovery }) => {
        const week = stored.get(id ?? '')
        if (!week || Boolean(week.isRecovery) === Boolean(isRecovery)) return []
        const { volumeTargetMinutes, tssTarget } = week
        return [[week.id, { isRecovery: Boolean(week.isRecovery), volumeTargetMinutes, tssTarget }]]
      })
    )
  )
}

/**
 * The targets that the recovery rhythm gave the weeks of this request, if it was saved: worked out
 * from the request and from the recovery weeks that the plan has now.
 */
function targetsByRhythm(plan: any, blocks: StableBlock[], today: Date) {
  const stored = new Map<string, any>(
    plan.blocks.flatMap((block: any) => block.weeks.map((week: any) => [week.id, week]))
  )
  // The weeks of a template are all still to come.
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000)
  const dayOf = (day?: Date | null) =>
    (plan.isTemplate === false && day && new Date(day)) || tomorrow
  const weeks = recalculateUpcomingWeeks({
    today,
    recoveryRhythm: plan.recoveryRhythm || 4,
    blocks: blocks.map((block, order) => ({
      type: block.type,
      order,
      durationWeeks: block.weeks.length,
      weeks: block.weeks.map((week, index) => ({
        id: week.id ?? '',
        weekNumber: index + 1,
        startDate: dayOf(stored.get(week.id ?? '')?.startDate),
        endDate: dayOf(stored.get(week.id ?? '')?.endDate),
        isRecovery: Boolean(week.isRecovery),
        volumeTargetMinutes: week.volumeTargetMinutes,
        tssTarget: week.tssTarget
      }))
    })),
    chooseRecovery: ({ id }) => Boolean(stored.get(id)?.isRecovery)
  })
  return new Map(
    weeks.map(({ id, volumeTargetMinutes, tssTarget }) => [id, { volumeTargetMinutes, tssTarget }])
  )
}

const PLAN_FIELDS = [
  'name',
  'description',
  'coachNotes',
  'athleteNotes',
  'difficulty',
  'strategy',
  'recoveryRhythm',
  'isPublic'
] as const

type SentPlan = { [K in (typeof PLAN_FIELDS)[number]]?: unknown } & {
  blocks: StableBlock[]
  sendsNullLoads?: boolean
  removedWorkoutIds?: string[]
}

export const isCompletedInPlan = (workout: any) =>
  Boolean(
    workout.completed ||
    workout.completionStatus === 'COMPLETED' ||
    workout.completedWorkouts?.length
  )

/** Whether the plan has everything the request asks for, so that no edit gets lost without a save. */
export async function isPlanAlreadySaved(
  client: Prisma.TransactionClient,
  plan: any,
  userId: string,
  sentPlan: SentPlan,
  profiles: any[],
  today: Date
): Promise<boolean> {
  // A save keeps what the request leaves out, also a race that it names as a generated session.
  const request =
    plan.isTemplate === false
      ? {
          ...sentPlan,
          blocks: withLeftOutWorkouts(plan, sentPlan.blocks, new Set(sentPlan.removedWorkoutIds))
        }
      : sentPlan
  const storedWeeks = new Map<string, any>()
  const storedWorkouts = new Map<string, any>()
  for (const block of plan.blocks) {
    for (const week of block.weeks) {
      storedWeeks.set(week.id, week)
      for (const workout of week.workouts) storedWorkouts.set(workout.id, { ...workout, week })
    }
  }

  const byRhythm = targetsByRhythm(plan, request.blocks, today)
  /** The new targets of a week whose status changed, unless the request itself set others. */
  const adjustedTargets = (id = '') => {
    const { volumeTargetMinutes, tssTarget } = storedWeeks.get(id) ?? {}
    const targets = byRhythm.get(id)
    return targets?.volumeTargetMinutes === volumeTargetMinutes && targets?.tssTarget === tssTarget
      ? targets
      : undefined
  }

  const weeks = new Map<string, any>()
  const blocks = request.blocks.map((block) => ({
    ...block,
    weeks: block.weeks.map((week) => {
      const requested = {
        ...week,
        ...adjustedTargets(week.id),
        focus: week.focus === undefined ? storedWeeks.get(week.id ?? '')?.focus : week.focus,
        workouts: [] as any[]
      }
      weeks.set(week.id ?? '', requested)
      return requested
    })
  }))

  const sent = request.blocks.flatMap((block) =>
    block.weeks.flatMap((week) => week.workouts.map((workout) => ({ workout, weekId: week.id })))
  )
  const elsewhere = sent.flatMap(({ workout, weekId }) => {
    const stored = storedWorkouts.get(workout.id ?? '')
    return stored?.externalId && stored.week.id !== weekId ? [stored.externalId as string] : []
  })
  const raceIds =
    plan.isTemplate === false ? await findRaceIds(client, userId, elsewhere) : new Set<string>()

  // Only new weeks move the others
  const mayShiftWeeks = request.blocks.some((block) => block.weeks.some((week) => week.tempId))

  for (const { workout, weekId } of sent) {
    const stored = storedWorkouts.get(workout.id ?? '')
    if (!stored) return false
    // Added by the save that is repeated, which gave it the athlete's paces
    const added = workout as typeof workout & { newId?: string; libraryTemplateId?: string }
    const isAddedFromLibrary = plan.isTemplate === false && added.newId && added.libraryTemplateId
    const { fields } = architectWorkoutWrite(
      isAddedFromLibrary ? athletesLibrarySession(workout, profiles) : workout,
      stored,
      profiles,
      request.sendsNullLoads
    )
    // These keep their day when the weeks move, and so end up in the week that has it then.
    const isDone = plan.isTemplate === false && isCompletedInPlan(stored)
    const isRace = mayShiftWeeks && plan.isTemplate === false && isAthleteRace(stored, raceIds)
    const week = weeks.get(isDone || isRace ? stored.week.id : (weekId ?? ''))
    const weekday = isDone ? planWeekday(plan, stored) : workout.dayIndex
    week?.workouts.push({
      ...stored,
      ...changedSessionFields(stored, fields),
      dayIndex: weekday,
      date: templateWorkoutDate(stored.date, weekday)
    })
  }

  const requested = { ...plan, blocks }
  for (const key of PLAN_FIELDS) {
    if (request[key] !== undefined) requested[key] = request[key]
  }
  return planRevision(requested) === planRevision(plan)
}
