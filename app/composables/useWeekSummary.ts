import { getStressScore } from '~~/shared/training-load'
import type { CalendarActivity } from '~/types/calendar'

export function getWeekSummary(weekDays: { activities: CalendarActivity[] }[]) {
  let lastCTL: number | null = null
  let lastATL: number | null = null
  let lastTSB: number | null = null

  const linked = new Map<string, NonNullable<CalendarActivity['linkedPlannedWorkout']>>()
  for (const day of weekDays) {
    for (const activity of day.activities) {
      const plan = activity.linkedPlannedWorkout
      if (activity.source === 'completed' && plan) linked.set(plan.id, plan)
    }
  }

  const summary = weekDays.reduce(
    (acc, day) => {
      day.activities.forEach((act) => {
        if (act.source === 'completed') {
          acc.duration += act.duration || 0
          acc.distance += act.distance || 0
          acc.tss += getStressScore(act)
          if (act.ctl !== null && act.ctl !== undefined) lastCTL = act.ctl
          if (act.atl !== null && act.atl !== undefined) lastATL = act.atl
        } else if (
          act.source === 'planned' &&
          !linked.has(act.id) &&
          act.status !== 'completed_plan' &&
          act.status !== 'skipped'
        ) {
          acc.plannedDuration += act.plannedDuration || 0
          acc.plannedDistance += act.plannedDistance || 0
          acc.plannedTss += act.plannedTss || 0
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
      duration: 0,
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
  let {
    plannedDuration: targetDuration,
    plannedTss: targetTss,
    plannedDistance: targetDistance
  } = summary
  for (const plan of linked.values()) {
    targetDuration += plan.duration ?? plan.durationSec ?? 0
    targetDistance += plan.distance ?? 0
    targetTss += plan.tss ?? 0
  }
  return { ...summary, targetDuration, targetDistance, targetTss }
}
