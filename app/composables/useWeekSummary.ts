import { isPlannedNote } from '~~/shared/planned-note'
import { getTssLoad } from '~~/shared/training-load'
import type { CalendarActivity } from '~/types/calendar'

/** The plans of the week's days that a loaded activity is linked to, each one once. */
export function getLinkedPlans(
  weekDays: { date?: Date; activities: CalendarActivity[] }[],
  loaded: CalendarActivity[]
) {
  const linked = new Map<string, NonNullable<CalendarActivity['linkedPlannedWorkout']>>()
  const days = new Set(
    weekDays.flatMap((day) => (day.date ? [day.date.toISOString().slice(0, 10)] : []))
  )
  for (const activity of loaded) {
    const plan = activity.linkedPlannedWorkout
    if (activity.source !== 'completed' || !plan || plan.type === 'Rest' || isPlannedNote(plan))
      continue
    const inWeek =
      plan.date && days.size
        ? days.has(plan.date.slice(0, 10))
        : weekDays.some((day) => day.activities.includes(activity))
    if (inWeek) linked.set(plan.id, plan)
  }
  return linked
}

export function getWeekSummary(
  weekDays: { date?: Date; activities: CalendarActivity[] }[],
  loaded: CalendarActivity[] = weekDays.flatMap((day) => day.activities)
) {
  let lastCTL: number | null = null
  let lastATL: number | null = null
  let lastTSB: number | null = null

  const linked = getLinkedPlans(weekDays, loaded)

  const summary = weekDays.reduce(
    (acc, day) => {
      // A day's recordings come in no particular order: the latest one counts.
      let ctlAt = -Infinity
      let atlAt = -Infinity
      day.activities.forEach((act) => {
        if (act.source === 'completed') {
          acc.hasCompleted = true
          acc.duration += act.duration || 0
          acc.distance += act.distance || 0
          acc.tss += getTssLoad(act)
          const at = Date.parse(act.date) || 0
          if (act.ctl !== null && act.ctl !== undefined && at >= ctlAt) {
            lastCTL = act.ctl
            ctlAt = at
          }
          if (act.atl !== null && act.atl !== undefined && at >= atlAt) {
            lastATL = act.atl
            atlAt = at
          }
        } else if (
          act.source === 'planned' &&
          !linked.has(act.id) &&
          act.status !== 'skipped' &&
          act.status !== 'note' &&
          act.type !== 'Rest'
        ) {
          acc.targetDuration += act.plannedDuration || 0
          acc.targetDistance += act.plannedDistance || 0
          acc.targetTss += act.plannedTss || 0
          if (act.isDoneElsewhere) return
          if (act.status === 'completed_plan') {
            // Marked done without an activity: it was done as planned.
            acc.hasCompleted = true
            acc.markedDone.push(act)
            acc.duration += act.plannedDuration || 0
            acc.distance += act.plannedDistance || 0
            acc.tss += act.plannedTss || 0
          } else {
            acc.plannedDuration += act.plannedDuration || 0
            acc.plannedDistance += act.plannedDistance || 0
            acc.plannedTss += act.plannedTss || 0
          }
        }
      })

      if (lastCTL !== null && lastATL !== null) {
        lastTSB = lastCTL - lastATL
      }

      return {
        ...acc,
        ctl: lastCTL,
        atl: lastATL,
        tsb: lastTSB
      }
    },
    {
      hasCompleted: false,
      markedDone: [] as CalendarActivity[],
      duration: 0,
      targetDuration: 0,
      targetDistance: 0,
      targetTss: 0,
      distance: 0,
      tss: 0,
      plannedDuration: 0,
      plannedDistance: 0,
      plannedTss: 0,
      ctl: null as number | null,
      atl: null as number | null,
      tsb: null as number | null
    }
  )
  for (const plan of linked.values()) {
    summary.targetDuration += plan.duration ?? plan.durationSec ?? 0
    summary.targetDistance += plan.distance ?? 0
    summary.targetTss += plan.tss ?? 0
  }
  return summary
}

/** Nothing done in a week that is not over: its plan is what there is to show, not a zero. */
export function isWeekAhead(summary: ReturnType<typeof getWeekSummary>, isPast: boolean) {
  return !isPast && !summary.hasCompleted && (summary.targetDuration > 0 || summary.targetTss > 0)
}
