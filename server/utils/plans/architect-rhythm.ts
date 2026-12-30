import { NEW_WEEK_TARGETS } from '../../../shared/new-week-targets'
import { isAddedWeekRecovery, recalculateUpcomingWeeks, type rhythmWeeks } from './week-targets'

type SentWeek = {
  id?: string
  weekNumber: number
  volumeTargetMinutes: number
  tssTarget: number
  isRecovery?: boolean
}

export type AdjustedWeek = { isRecovery: boolean; volumeTargetMinutes?: number; tssTarget?: number }

type ArchitectPlan = { isTemplate?: boolean; recoveryRhythm?: number | null; blocks: any[] }

/**
 * The coming weeks whose recovery status the athlete or coach chose: those that differ from what the
 * old rhythm gives. A plan without any recovery week never had the rhythm applied.
 */
function chosenRecoveryWeeks(plan: ArchitectPlan, oldRhythm: number, today: Date) {
  const weeks = [...plan.blocks]
    .sort((a, b) => a.order - b.order)
    .flatMap((block) =>
      [...block.weeks]
        .sort((a, b) => a.weekNumber - b.weekNumber)
        .map((week) => ({ week, blockType: block.type as string }))
    )
  const hasRecovery = weeks.some(({ week }) => week.isRecovery)
  const hasBegun = (week: any) =>
    plan.isTemplate === false && Boolean(week.startDate) && new Date(week.startDate) <= today
  const differences = (countsFromElapsed: boolean) => {
    const before: ReturnType<typeof rhythmWeeks> = []
    const chosen = new Set<string>()
    for (const { week, blockType } of weeks) {
      const isRecovery = Boolean(week.isRecovery)
      const expected = isAddedWeekRecovery({ before, recoveryRhythm: oldRhythm, blockType })
      before.push({
        isRecovery: countsFromElapsed && hasBegun(week) ? isRecovery : expected,
        blockType
      })
      if (hasBegun(week)) continue
      if (isRecovery !== expected && (isRecovery || hasRecovery)) chosen.add(week.id)
    }
    return chosen
  }
  // The old rhythm counts from the start of the plan, or, when it was itself a change during the
  // plan, from the weeks as they were by then. The count that explains more weeks is the right one.
  const fromElapsed = differences(true)
  const fromStart = differences(false)
  return fromStart.size < fromElapsed.size ? fromStart : fromElapsed
}

/**
 * Applies the recovery rhythm after it was changed in the plan editor, or to the weeks added there.
 * Weeks that have begun and chosen ones keep their status. Targets follow a changed status, unless
 * the same save sets them.
 */
export function applyArchitectRhythm<W extends SentWeek>(options: {
  plan: ArchitectPlan
  blocks: Array<{ type: string; weeks: W[] }>
  recoveryRhythm?: number
  today: Date
  /** None for the weeks of a template, which are all still to come. */
  datesOf: (blockIndex: number, weekIndex: number) => { start: Date; end: Date } | undefined
}) {
  const { plan, blocks, today, datesOf } = options
  const oldRhythm = plan.recoveryRhythm || 4
  const rhythm = options.recoveryRhythm ?? oldRhythm
  const changed = rhythm !== oldRhythm
  const adjusted = new Map<W, AdjustedWeek>()
  const isNew = blocks.some((block) => block.weeks.some((week) => !week.id))
  if (!changed && !isNew) return { changed, weeks: adjusted }

  const stored = new Map<string, any>(
    plan.blocks.flatMap((block) => block.weeks.map((week: any) => [week.id, week]))
  )
  const chosen = chosenRecoveryWeeks(plan, oldRhythm, today)
  const sent = new Map<string, W>()
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000)

  const inOrder = blocks.flatMap((block) => block.weeks)
  /** Whether a stored recovery week comes right after this one, so that no two follow each other. */
  const isBeforeRecovery = (week: W) => {
    const id = inOrder[inOrder.indexOf(week) + 1]?.id
    return Boolean(id && (!changed || chosen.has(id)) && stored.get(id)?.isRecovery)
  }

  const targets = recalculateUpcomingWeeks({
    today,
    recoveryRhythm: rhythm,
    blocks: blocks.map((block, blockIndex) => ({
      type: block.type,
      order: blockIndex,
      durationWeeks: block.weeks.length,
      weeks: block.weeks.map((week, weekIndex) => {
        const id = week.id ?? `new-${blockIndex}-${weekIndex}`
        sent.set(id, week)
        const dates = datesOf(blockIndex, weekIndex)
        return {
          id,
          weekNumber: weekIndex + 1,
          startDate: dates?.start ?? tomorrow,
          endDate: dates?.end ?? tomorrow,
          isRecovery: Boolean(stored.get(id)?.isRecovery ?? week.isRecovery),
          volumeTargetMinutes: week.volumeTargetMinutes,
          tssTarget: week.tssTarget
        }
      })
    })),
    chooseRecovery: ({ id, isRecovery }, before, blockType) => {
      const week = sent.get(id)!
      // A copied week brings its status along.
      const keeps = week.id ? !changed || chosen.has(id) : week.isRecovery !== undefined
      if (keeps) return isRecovery
      if (!week.id && isBeforeRecovery(week)) return false
      return isAddedWeekRecovery({ before, recoveryRhythm: rhythm, blockType })
    }
  })

  for (const { id, isRecovery, volumeTargetMinutes, tssTarget } of targets) {
    const week = sent.get(id)!
    const old = week.id ? stored.get(week.id) : NEW_WEEK_TARGETS
    const isUntouched =
      week.volumeTargetMinutes === old.volumeTargetMinutes && week.tssTarget === old.tssTarget
    adjusted.set(week, { isRecovery, ...(isUntouched && { volumeTargetMinutes, tssTarget }) })
  }
  return { changed, weeks: adjusted }
}
