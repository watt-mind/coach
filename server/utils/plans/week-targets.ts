/**
 * Shared computation of TrainingWeek volume/TSS targets.
 *
 * Historically the plan wizard (initialize endpoint) had the full logic inline
 * (volumeHours, recovery reduction, taper factor) while every other call site
 * (structure replan, add block, extend block) used a stripped-down helper that
 * ignored the athlete's chosen volume and always reset new weeks to the 450min
 * default. This module is the single source of truth for all of them. (CW-318)
 */
import { isRestWeek } from '../../../shared/rest-week'

export const DEFAULT_WEEKLY_VOLUME_MINUTES = 450
export const LOW_WEEKLY_VOLUME_MINUTES = 240
export const HIGH_WEEKLY_VOLUME_MINUTES = 600
export const RECOVERY_WEEK_FACTOR = 0.6
/** Heuristic TSS per hour used for week targets across the app. */
export const TSS_PER_HOUR = 50

/** Changing the volume of a week changes its TSS target only since then. */
const TSS_FOLLOWS_VOLUME_SINCE = new Date('2026-12-25T00:00:00Z')

// Older volume changes left the stored TSS target behind. For those weeks the limit is never below
// what their volume usually brings, so that such a target can't shrink a correct week.
export const ownTssTarget = (week: {
  volumeTargetMinutes: number
  tssTarget: number
  updatedAt?: Date
}) => {
  if (!week.tssTarget) return null
  if (week.updatedAt && week.updatedAt >= TSS_FOLLOWS_VOLUME_SINCE) return week.tssTarget
  const usualTss = Math.round(((week.volumeTargetMinutes || 0) / 60) * TSS_PER_HOUR)
  return Math.max(week.tssTarget, usualTss)
}

/**
 * The target to save with a change of a week that leaves its targets alone. Any change makes the
 * week recent for `ownTssTarget`, which would then trust a target that an older one left behind.
 */
export function outdatedTssTarget(
  week: Parameters<typeof ownTssTarget>[0],
  change: { volumeTargetMinutes?: number; tssTarget?: number }
): { tssTarget?: number } {
  if (!week.updatedAt) return {}
  if (change.volumeTargetMinutes !== undefined || change.tssTarget !== undefined) return {}
  const tssTarget = ownTssTarget(week)
  return tssTarget && tssTarget !== week.tssTarget ? { tssTarget } : {}
}

/** The TSS target that belongs to a week's new volume: the week keeps its TSS per hour. */
export function scaleTssTargetToVolume(
  week: Parameters<typeof ownTssTarget>[0],
  volumeTargetMinutes: number
): number {
  const tssTarget = week.updatedAt ? ownTssTarget(week) : week.tssTarget
  const tssPerHour =
    week.volumeTargetMinutes > 0 && tssTarget
      ? (tssTarget / week.volumeTargetMinutes) * 60
      : TSS_PER_HOUR
  return Math.round((volumeTargetMinutes / 60) * tssPerHour)
}

/**
 * Ramp-rate cap (CW-320): a brand-new plan must not prescribe a multiple of
 * what the athlete has actually been training. Week 1's loading volume is
 * capped at recent 4-week average x RAMP_BASE_MULTIPLIER (with an absolute
 * floor so low-history athletes can still start), then the allowance grows
 * RAMP_GROWTH_PER_LOADING_WEEK per loading week until the athlete's chosen
 * volume is reached. The cap only ever lowers targets, never raises them.
 */
export const RAMP_BASE_MULTIPLIER = 1.2
export const RAMP_GROWTH_PER_LOADING_WEEK = 1.1
export const RAMP_FLOOR_MINUTES = 240

export function computeRampBaseMinutes(recentWeeklyAvgMinutes: number): number {
  return Math.round(
    Math.max((recentWeeklyAvgMinutes || 0) * RAMP_BASE_MULTIPLIER, RAMP_FLOOR_MINUTES)
  )
}

export function applyRampCap(
  baseVolumeMinutes: number,
  loadingWeekOrdinal: number,
  rampBaseMinutes?: number | null
): number {
  if (!rampBaseMinutes || rampBaseMinutes <= 0) return baseVolumeMinutes
  const cap = Math.round(
    rampBaseMinutes * Math.pow(RAMP_GROWTH_PER_LOADING_WEEK, Math.max(0, loadingWeekOrdinal - 1))
  )
  return Math.min(baseVolumeMinutes, cap)
}

/**
 * Loading weeks from the current week up to `before`: the place of a new week on the ramp, counted
 * like `recalculateUpcomingWeeks` does.
 */
export function countLoadingWeeks(
  weeks: Array<{
    isRecovery?: boolean | null
    volumeTargetMinutes?: number | null
    tssTarget?: number | null
    startDate: Date
    endDate: Date
  }>,
  today: Date,
  before: Date
): number {
  return weeks.filter(
    (w) => !w.isRecovery && !isRestWeek(w) && w.endDate >= today && w.startDate < before
  ).length
}

export interface WeekTargetOptions {
  blockType: string
  /** 1-based week number within the block. */
  weekNumber: number
  blockDurationWeeks: number
  isRecovery: boolean
  /** Weekly loading volume in minutes (athlete's wizard choice or derived). */
  baseVolumeMinutes?: number | null
  /** When set, caps the loading volume by ramp allowance before recovery/taper factors. */
  rampBaseMinutes?: number | null
  /** 1-based count of loading weeks up to and including this week's position. */
  loadingWeekOrdinal?: number
}

export function baseWeeklyVolumeMinutes(
  volumeHours?: number | null,
  volumePreference?: string | null
): number {
  if (volumeHours && volumeHours > 0) return Math.round(volumeHours * 60)
  if (volumePreference === 'LOW') return LOW_WEEKLY_VOLUME_MINUTES
  if (volumePreference === 'HIGH') return HIGH_WEEKLY_VOLUME_MINUTES
  return DEFAULT_WEEKLY_VOLUME_MINUTES
}

/**
 * Recovers the plan's loading-week volume from already-persisted weeks, since
 * older plans do not store the wizard's volumeHours. The max non-recovery
 * target is the loading volume (recovery/taper weeks are reduced from it).
 * The chosen volume (TrainingPlan.weeklyVolumeMinutes) only lowers it: the
 * coming weeks may still be building up to that volume, and weeks that are over
 * keep targets from before the choice. With `blockType`, the weeks of a taper don't count next to
 * a chosen volume.
 */
export function deriveBaseVolumeMinutesFromWeeks(
  weeks: Array<{
    volumeTargetMinutes?: number | null
    isRecovery?: boolean | null
    endDate?: Date
    blockType?: string
  }>,
  chosen?: { volumeMinutes: number | null; today: Date }
): number | null {
  const chosenVolumeMinutes = chosen?.volumeMinutes
  const loadingWeeks = weeks.filter(
    (w) =>
      !w.isRecovery &&
      (w.volumeTargetMinutes || 0) > 0 &&
      !(chosenVolumeMinutes && w.blockType === 'PEAK')
  )
  const comingWeeks = chosenVolumeMinutes
    ? loadingWeeks.filter((w) => w.endDate && w.endDate >= chosen.today)
    : []
  const loadingTargets = (comingWeeks.length > 0 ? comingWeeks : loadingWeeks).map(
    (w) => w.volumeTargetMinutes!
  )
  if (loadingTargets.length === 0) return chosenVolumeMinutes ?? null
  return Math.min(Math.max(...loadingTargets), chosenVolumeMinutes ?? Infinity)
}

const RECOVERY_RHYTHMS: Record<number, string> = {
  2: '1:1 (Return to Play)',
  3: '2:1 (Masters/High-Stress)',
  4: '3:1 (Standard)',
  5: '4:1 (Professional)'
}

/** The loading and recovery weeks of a plan, for AI prompts. A rhythm of 4 is 3:1. */
export function describeRecoveryRhythm(recoveryRhythm: number | null | undefined): string {
  return RECOVERY_RHYTHMS[recoveryRhythm ?? 4] ?? RECOVERY_RHYTHMS[4]!
}

const isTaperBlock = (blockType: string) => blockType === 'PEAK' || blockType === 'RACE'

/**
 * The weeks of the loading blocks right before the block with this `order`. The recovery rhythm runs
 * on across them, and starts again after a PEAK or RACE block.
 */
export function rhythmWeeksBefore(
  blocks: Array<{ type: string; order: number; durationWeeks: number }>,
  order: number
): number {
  let weeks = 0
  const before = blocks.filter((b) => b.order < order).sort((a, b) => b.order - a.order)
  for (const block of before) {
    if (isTaperBlock(block.type)) break
    weeks += block.durationWeeks
  }
  return weeks
}

/**
 * Standard recovery-week cadence: every Nth week, except in PEAK/RACE blocks. `weekNumber` counts
 * from the start of the rhythm, see `rhythmWeeksBefore`.
 */
export function isRecoveryWeek(
  weekNumber: number,
  recoveryRhythm: number,
  blockType: string
): boolean {
  if (isTaperBlock(blockType)) return false
  return recoveryRhythm > 0 && weekNumber % recoveryRhythm === 0
}

type RhythmWeek = { isRecovery?: boolean | null; blockType: string }

/** The weeks at the end of this list that came after its last recovery week or taper. */
function weeksSinceRecovery(weeks: RhythmWeek[]): number {
  const last = weeks.findLastIndex((week) => week.isRecovery || isTaperBlock(week.blockType))
  return weeks.length - 1 - last
}

/** The weeks of these blocks in the order of the plan. */
export function rhythmWeeks(
  blocks: Array<{
    type: string
    order: number
    weeks: Array<{ isRecovery: boolean; weekNumber: number }>
  }>
): RhythmWeek[] {
  return [...blocks]
    .sort((a, b) => a.order - b.order)
    .flatMap((block) =>
      [...block.weeks]
        .sort((a, b) => a.weekNumber - b.weekNumber)
        .map((week) => ({ isRecovery: week.isRecovery, blockType: block.type }))
    )
}

/**
 * Whether a week that is added to an existing plan is a recovery week. The stored weeks decide, not
 * their numbers: blocks are resized and moved, and the athlete can mark a week as recovery.
 */
export function isAddedWeekRecovery(options: {
  before: RhythmWeek[]
  /** The stored week right after the added ones, when this is the last of them. */
  next?: RhythmWeek
  recoveryRhythm: number
  blockType: string
}): boolean {
  const { before, next, recoveryRhythm, blockType } = options
  if (isTaperBlock(blockType) || recoveryRhythm <= 0 || next?.isRecovery) return false
  return weeksSinceRecovery(before) + 1 >= recoveryRhythm
}

/** The part of the loading volume that `calculateWeekTargets` plans for this week. */
function loadingVolumeFactor(
  options: Pick<WeekTargetOptions, 'blockType' | 'weekNumber' | 'blockDurationWeeks' | 'isRecovery'>
): number {
  const taper =
    options.blockType === 'PEAK' ? 1 - (options.weekNumber / options.blockDurationWeeks) * 0.5 : 1
  return (options.isRecovery ? RECOVERY_WEEK_FACTOR : 1) * taper
}

export interface TargetBlock {
  id: string
  type: string
  durationWeeks: number
  weeks: Array<{
    id: string
    weekNumber: number
    isRecovery: boolean
    volumeTargetMinutes: number
    tssTarget: number
  }>
}

/** Recovery and taper targets are rounded, so the volume they came from is known to a few minutes. */
const isSameVolume = (a: number, b: number) => Math.abs(a - b) <= 3

/**
 * The loading volume behind the targets of each week, by week id, for the weeks whose targets the
 * plan calculated. Nothing stored marks a target that the athlete typed, so a week is left out
 * unless it has the calculated TSS and either the volume of the plan or a step of its ramp.
 */
function calculatedLoadingVolumes(
  blocks: TargetBlock[],
  chosenVolumeMinutes?: number | null
): Map<string, number> {
  const weeks = blocks.flatMap((block) =>
    block.weeks.flatMap((week) => {
      const { volumeTargetMinutes: minutes, tssTarget } = week
      if (!minutes || Math.abs(tssTarget - (minutes / 60) * TSS_PER_HOUR) > 1) return []
      const factor = loadingVolumeFactor({
        ...week,
        blockType: block.type,
        blockDurationWeeks: block.durationWeeks
      })
      return [{ id: week.id, volume: Math.round(minutes / factor) }]
    })
  )
  const countOf = (volume: number) => weeks.filter((w) => isSameVolume(w.volume, volume)).length
  const planVolume =
    chosenVolumeMinutes ??
    [...weeks].sort((a, b) => countOf(b.volume) - countOf(a.volume) || b.volume - a.volume)[0]
      ?.volume
  if (!planVolume) return new Map()

  const isNextStep = (from: number, to: number) =>
    isSameVolume(from * RAMP_GROWTH_PER_LOADING_WEEK, to)
  return new Map(
    weeks
      .filter(
        ({ volume }) =>
          isSameVolume(volume, planVolume) ||
          (volume < planVolume &&
            weeks.some((w) => isNextStep(volume, w.volume) || isNextStep(w.volume, volume)))
      )
      // The exact volume of the plan, so that a change and its undoing give the same targets
      .map(({ id, volume }) => [id, isSameVolume(volume, planVolume) ? planVolume : volume])
  )
}

/**
 * The new targets of the weeks of a block after a change of its type or length, or of the recovery
 * state of one week. Only weeks whose share of the loading volume changes are returned, and none
 * with targets that the athlete typed.
 */
export function retargetWeeks(options: {
  /** All blocks of the plan, as they were before the change. */
  blocks: TargetBlock[]
  chosenVolumeMinutes?: number | null
  blockId: string
  change: { type?: string; durationWeeks?: number; recovery?: { weekId: string; is: boolean } }
}): Array<{ id: string; weekNumber: number; volumeTargetMinutes: number; tssTarget: number }> {
  const { blocks, chosenVolumeMinutes, blockId, change } = options
  const block = blocks.find(({ id }) => id === blockId)
  if (!block) return []
  const volumes = calculatedLoadingVolumes(blocks, chosenVolumeMinutes)

  return block.weeks.flatMap((week) => {
    const baseVolumeMinutes = volumes.get(week.id)
    const before = {
      blockType: block.type,
      blockDurationWeeks: block.durationWeeks,
      weekNumber: week.weekNumber,
      isRecovery: week.isRecovery
    }
    const after = {
      ...before,
      blockType: change.type ?? block.type,
      blockDurationWeeks: change.durationWeeks ?? block.durationWeeks,
      isRecovery: change.recovery?.weekId === week.id ? change.recovery.is : week.isRecovery
    }
    if (
      !baseVolumeMinutes ||
      week.weekNumber > after.blockDurationWeeks ||
      loadingVolumeFactor(before) === loadingVolumeFactor(after)
    ) {
      return []
    }
    return {
      id: week.id,
      weekNumber: week.weekNumber,
      ...calculateWeekTargets({ ...after, baseVolumeMinutes })
    }
  })
}

export function calculateWeekTargets(options: WeekTargetOptions): {
  volumeTargetMinutes: number
  tssTarget: number
} {
  let targetMinutes = options.baseVolumeMinutes || DEFAULT_WEEKLY_VOLUME_MINUTES

  if (options.rampBaseMinutes && options.loadingWeekOrdinal) {
    targetMinutes = applyRampCap(targetMinutes, options.loadingWeekOrdinal, options.rampBaseMinutes)
  }

  if (options.isRecovery) {
    targetMinutes = Math.round(targetMinutes * RECOVERY_WEEK_FACTOR)
  }

  if (options.blockType === 'PEAK') {
    // Progressive taper: e.g. 2-week peak block -> week 1 at 75%, week 2 at 50%
    const taperFactor = 1 - (options.weekNumber / options.blockDurationWeeks) * 0.5
    targetMinutes = Math.round(targetMinutes * taperFactor)
  }

  return {
    volumeTargetMinutes: targetMinutes,
    tssTarget: Math.round((targetMinutes / 60) * TSS_PER_HOUR)
  }
}

export interface UpcomingWeeksOptions {
  blocks: Array<{
    type: string
    order: number
    durationWeeks: number
    weeks: Array<{
      id: string
      weekNumber: number
      startDate: Date
      endDate: Date
      isRecovery: boolean
      volumeTargetMinutes: number
      tssTarget?: number
    }>
  }>
  /** The athlete's calendar day at UTC midnight. */
  today: Date
  /** The new weekly loading volume. Without it, only weeks whose recovery status changes move. */
  baseVolumeMinutes?: number | null
  /** The new recovery rhythm. The current week keeps its status. */
  recoveryRhythm?: number | null
  rampBaseMinutes?: number | null
  /** The volume that the athlete chose earlier, which a change of the rhythm alone must not exceed. */
  chosenVolumeMinutes?: number | null
  /** Decides instead of the rhythm, for the weeks still to come. */
  chooseRecovery?: (
    week: { id: string; isRecovery: boolean },
    before: RhythmWeek[],
    blockType: string
  ) => boolean
}

/** New targets for the current and coming weeks after a change of the plan's settings. */
export function recalculateUpcomingWeeks(options: UpcomingWeeksOptions) {
  const { today, baseVolumeMinutes, recoveryRhythm, rampBaseMinutes, chosenVolumeMinutes } = options
  const weeks = [...options.blocks]
    .sort((a, b) => a.order - b.order)
    .flatMap((block) =>
      [...block.weeks].sort((a, b) => a.weekNumber - b.weekNumber).map((week) => ({ block, week }))
    )

  // A week that is over can have the volume from before a break or an earlier choice.
  const isComingLoadingWeek = ({ block, week }: (typeof weeks)[number]) =>
    !week.isRecovery && !isRestWeek(week) && !isTaperBlock(block.type) && week.endDate >= today

  let loadingWeekOrdinal = 0
  const before: RhythmWeek[] = []
  return weeks.flatMap(({ block, week }, index) => {
    let isRecovery = week.isRecovery
    if (recoveryRhythm && week.startDate > today) {
      isRecovery = options.chooseRecovery
        ? options.chooseRecovery(week, before, block.type)
        : isAddedWeekRecovery({ before, recoveryRhythm, blockType: block.type })
    }
    before.push({ isRecovery, blockType: block.type })
    if (week.endDate < today) return []

    // A week set to 0 hours stays off, whatever the plan's volume.
    if (isRestWeek(week)) {
      return isRecovery === week.isRecovery
        ? []
        : [{ id: week.id, isRecovery, volumeTargetMinutes: 0, tssTarget: 0 }]
    }
    if (!isRecovery) loadingWeekOrdinal++

    const targets = {
      blockType: block.type,
      weekNumber: week.weekNumber,
      blockDurationWeeks: block.durationWeeks,
      isRecovery
    }
    if (baseVolumeMinutes) {
      return {
        id: week.id,
        isRecovery,
        ...calculateWeekTargets({
          ...targets,
          baseVolumeMinutes,
          rampBaseMinutes,
          loadingWeekOrdinal: Math.max(1, loadingWeekOrdinal)
        })
      }
    }
    if (isRecovery === week.isRecovery) return []

    // Only the rhythm changed: stay at the level the plan has built up to around this week.
    const loadingWeek = isRecovery
      ? week
      : (
          weeks.slice(0, index).findLast(isComingLoadingWeek) ??
          weeks.slice(index).find(isComingLoadingWeek)
        )?.week
    // A week can have a target for its load only, or for its volume only. It keeps having just one.
    const isLoadOnly = week.volumeTargetMinutes === 0
    const isVolumeOnly = week.tssTarget === 0
    const levelOf = ({ volumeTargetMinutes, tssTarget = 0 }: typeof week) =>
      isLoadOnly ? (tssTarget / TSS_PER_HOUR) * 60 : volumeTargetMinutes
    const loadingMinutes =
      (loadingWeek && levelOf(loadingWeek)) || Math.round(levelOf(week) / RECOVERY_WEEK_FACTOR)
    return {
      id: week.id,
      isRecovery,
      ...calculateWeekTargets({
        ...targets,
        baseVolumeMinutes: isRecovery
          ? loadingMinutes
          : Math.min(loadingMinutes, chosenVolumeMinutes || Infinity)
      }),
      ...(isLoadOnly && { volumeTargetMinutes: 0 }),
      ...(isVolumeOnly && { tssTarget: 0 })
    }
  })
}
