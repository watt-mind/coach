import type { Prisma, Workout } from '@prisma/client'
import { prisma } from '../db'
import { logger } from '@trigger.dev/sdk/v3'
import {
  completeLinkedPlan,
  findMatchingPlannedWorkoutForWorkout,
  linkLegsToMultisportPlan,
  resetPlanWithoutActivities
} from '../planned-workout-linking'
import { normalizeTSS } from '../normalize-tss'
import { CHOSEN_COPY, hasEditedTss, isEstimatedTSS, transferredPlanEdits } from '../workout-edits'
import { discardAdherenceIfRemeasured, discardPlanAdherence } from '../outdated-adherence'
import { discardAnalysisOfMissingData, discardResultsOfOldLoad } from '../workout-analysis-result'
import { refusedEffortFields } from '../power-metrics'
import { workoutRepository } from '../repositories/workoutRepository'
import { V2_HAS_DATA_SQL } from '../repositories/workoutStreamRepository'
import { adaptiveSport } from '../../../shared/adaptive-sports'
import { sportFamily } from '../../../shared/sport-family'
import { isMovedToOtherSport, namedWorkoutSport } from '../../../shared/workout-support-matrix'
import { workoutCadence } from '../../../shared/cadence'
import { readWorkoutEnergy } from '../../../shared/workout-energy'
import {
  compareRepeatedUploads,
  countSamples,
  coversRecording,
  findFullestRecording,
  hasClearlyMore,
  hasMore,
  isEditedUpload,
  isRepeatedUpload
} from '../repeated-uploads'
import { lockUser } from '../user-lock'
import { findOwnEntries, mergeRecord } from '../merge-record'
import { pbDetectionService, type ClearedBackfillMarker } from './pbDetectionService'
import { thresholdDetectionService } from './thresholdDetectionService'

export interface DuplicateGroup {
  workouts: Array<any> // Full workout objects
  bestWorkoutId: string
  toDelete: string[]
  /** The winner is a copy of a visible workout outside the group, so merging must not show it. */
  keepWinnerHidden?: boolean
  /** Members that cover a whole multisession activity: hidden, but never a source of data. */
  wholeCopyIds?: string[]
  /** Parts that were hidden behind such a copy and count again once it is hidden. */
  toShow?: string[]
  /** Visible workouts that were only brought together when they were compared once more. */
  comparedAgain?: true
  uncertain?: true
}

export type HiddenWorkoutIssue = 'cycle' | 'no_link' | 'foreign_link' | 'separate_recording'

export interface DuplicateRepairPlan {
  /** Hidden workouts that need a new state, and what is wrong with the current one. */
  issues: Array<{ id: string; issue: HiddenWorkoutIssue }>
  /** Groups for `mergeDuplicateGroup`. */
  merges: DuplicateGroup[]
  /** Workouts without any copy, which only have to become visible. */
  toShow: string[]
  /** Hidden workouts left as they are, because they would show an activity a second time. */
  held: string[]
}

export interface MergeDuplicateGroupResult {
  deletedCount: number
  keptCount: number
  /** True when the group was abandoned because it no longer describes the database. */
  skipped?: boolean
}

/**
 * Prisma raises `P2025` ("An operation failed because it depends on one or more
 * records that were required but not found") when a `where`-targeted row no
 * longer exists. Matched by `code` rather than `instanceof` because the concrete
 * error class differs between the query engines and is re-wrapped by the driver
 * adapter — same duck-typing the rest of the codebase uses (see
 * `server/api/auth/[...].ts`, `server/api/webhooks/revenuecat.post.ts`,
 * `trigger/ingest-intervals.ts`).
 */
function isRecordNotFoundError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'P2025'
}

const MERGE_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 }
const TRANSACTION_START_RETRY_DELAYS_MS = [500, 2_000, 5_000]

/**
 * No connection was free within `maxWait`, so nothing ran yet. Prisma uses the same `P2028` for
 * transactions that expired while running, which only differ in their message.
 */
function isTransactionStartError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: string; message?: string }
  return code === 'P2028' && Boolean(message?.includes('Unable to start a transaction'))
}

async function retryTransactionStart<T>(run: () => Promise<T>): Promise<T> {
  for (const delayMs of TRANSACTION_START_RETRY_DELAYS_MS) {
    try {
      return await run()
    } catch (error) {
      if (!isTransactionStartError(error)) throw error
      logger.warn('Could not start the merge transaction, retrying', { delayMs })
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
  return run()
}

const FIT_SESSION_SUFFIX = /_session_\d+$/

/** Whether the workout can be a session of a FIT file; Wahoo sends its workouts as FIT files. */
function isFromFitFile(workout: any): boolean {
  return workout.source === 'fit_file' || workout.source === 'wahoo'
}

function fitFileId(workout: any): string {
  return String(workout.externalId || '').replace(FIT_SESSION_SUFFIX, '')
}

/**
 * What the parts of one multisport activity have in common: the FIT file they were split from, or
 * the Garmin activity that Garmin sends next to its parts.
 */
function splitActivityId(workout: any): string {
  if (isFromFitFile(workout)) return fitFileId(workout)
  const parentId = workout.source === 'garmin' && workout.rawJson?.parentSummaryId
  return parentId ? `garmin:${parentId}` : ''
}

function garminParents(workouts: any[]) {
  const parents = new Map<string, any>()
  for (const w of workouts) {
    if (w.source !== 'garmin') continue
    const key = `garmin:${w.externalId}`
    if (!parents.has(key)) parents.set(key, w)
  }
  return parents
}

/** Whether Garmin names the workout as the whole of this multisport activity. */
function isGarminParent(workout: any, activityId: string): boolean {
  return workout.source === 'garmin' && activityId === `garmin:${workout.externalId}`
}

/**
 * Whether the parts that arrived cover the whole that Garmin sent. Without a leg there is a gap: at
 * the start, where none belongs, or one longer than any transition. Durations leave out pauses, so a
 * gap is only a missing leg when the durations of the others do not add up to the whole either.
 */
function coverGarminParent(legs: any[], parent: any): boolean {
  if (!(parent.durationSec > 0)) return true
  const startOf = (w: any) => new Date(w.date).getTime() / 1000
  const start = startOf(parent)
  const maxGap = Math.max(10 * 60, parent.durationSec * 0.1)
  if (startOf(legs[0]) - start > 5 * 60) return false
  const recorded = legs.reduce((sum, leg) => sum + (leg.durationSec || 0), 0)
  if (parent.durationSec - recorded <= maxGap) return true

  let coveredUntil = start
  for (const leg of legs) {
    if (startOf(leg) - coveredUntil > maxGap) return false
    coveredUntil = Math.max(coveredUntil, startOf(leg) + (leg.durationSec || 0))
  }
  return start + parent.durationSec - coveredUntil <= maxGap
}

/** Parts of one multisport activity (swim, bike, run) are separate workouts, however close. */
function areSameActivityParts(w1: any, w2: any): boolean {
  const activityId = splitActivityId(w1)
  return activityId !== '' && activityId === splitActivityId(w2) && w1.externalId !== w2.externalId
}

/** Whether two workouts are the whole of a multisport activity and one of its parts, as Garmin says. */
function areGarminWholeAndPart(w1: any, w2: any): boolean {
  return isGarminParent(w1, splitActivityId(w2)) || isGarminParent(w2, splitActivityId(w1))
}

/** Sessions of one FIT file, which no version merged with each other. */
function isSameFitFile(w1: any, w2: any): boolean {
  return isFromFitFile(w1) && areSameActivityParts(w1, w2)
}

/** The multisport activities that at least one of the workouts is a part of. */
function findSplitActivities(workouts: any[]): Set<string> {
  return new Set(
    workouts
      .filter((w) => w.source === 'garmin' || FIT_SESSION_SUFFIX.test(w.externalId || ''))
      .map(splitActivityId)
      .filter(Boolean)
  )
}

/**
 * Two recordings of one source with different ids, the second of which starts after the first one
 * ended: short pieces done back to back, not copies. An unknown duration proves nothing.
 */
function areSeparateRecordings(w1: any, w2: any): boolean {
  if (w1.source !== w2.source) return areConsecutiveSports(w1, w2)
  if (!w1.externalId || !w2.externalId) return false
  if (w1.externalId === w2.externalId) return false
  return startsAfterEnd(w1, w2)
}

/**
 * Whether two recordings, also of different sources, are different activities of which one starts
 * after the other ended, such as a warm-up walk before a run or two short rides. Without another
 * sport or distance, two clocks that differ explain the gap. Further apart, a start in a wrong time
 * zone does as well.
 */
export function areConsecutiveSports(w1: any, w2: any): boolean {
  const gapMs = Math.abs(new Date(w1.date).getTime() - new Date(w2.date).getTime())
  return (
    gapMs <= 30 * 60 * 1000 &&
    (!deduplicationService.areTypesSimilar(w1.type, w2.type) ||
      isAdaptiveBesidePlain(w1.type, w2.type) ||
      haveDifferentDistances(w1, w2)) &&
    startsAfterEnd(w1, w2)
  )
}

/** Further apart than this, the clocks of two devices are no explanation for other start times. */
const MAX_CLOCK_GAP_MS = 10 * 60 * 1000

/** Null for a type that names no sport of its own, or all parts of a multisport activity. */
function ownSport(type?: string | null): string | null {
  const sport = /brick/i.test(type || '') ? null : namedWorkoutSport(type)
  return sport === 'multisport' ? null : sport
}

/**
 * Whether two recordings are of sports with different names, of which one starts too long after the
 * other to be the same activity under a wrong name. A type without an own sport says nothing.
 * Neither does a recording with the title of the other.
 */
function areOtherSportsApart(w1: any, w2: any): boolean {
  if (haveSimilarTitles(w1, w2)) return false
  if (!ownSport(w1.type) || !ownSport(w2.type) || !isMovedToOtherSport(w1.type, w2.type)) {
    return false
  }
  if (deduplicationService.areTypesSimilar(w1.type, w2.type)) return false
  const gapMs = Math.abs(new Date(w1.date).getTime() - new Date(w2.date).getTime())
  const halfMs = Math.min(w1.durationSec, w2.durationSec) * 500
  return gapMs > MAX_CLOCK_GAP_MS || (halfMs > 0 && gapMs > halfMs)
}

/** Devices measure one route a few percent apart. A distance logged by hand is only a guess. */
const COPY_DISTANCE_TOLERANCE = 0.05

function haveDifferentDistances(w1: any, w2: any): boolean {
  if (w1.source === 'manual' || w2.source === 'manual') return false
  if (!(w1.distanceMeters > 0 && w2.distanceMeters > 0)) return false
  const longest = Math.max(w1.distanceMeters, w2.distanceMeters)
  return (
    Math.abs(w1.distanceMeters - w2.distanceMeters) >
    Math.max(20, longest * COPY_DISTANCE_TOLERANCE)
  )
}

/** A service can call a wheelchair session a run or walk, so only the times tell these apart. */
function isAdaptiveBesidePlain(t1?: string | null, t2?: string | null): boolean {
  return Boolean((adaptiveSport(t1) && sportFamily(t2)) || (adaptiveSport(t2) && sportFamily(t1)))
}

function startsAfterEnd(w1: any, w2: any): boolean {
  const gapSec = (new Date(w2.date).getTime() - new Date(w1.date).getTime()) / 1000
  const firstDurationSec = gapSec < 0 ? w2.durationSec : w1.durationSec
  // Durations are rounded to whole seconds.
  return gapSec !== 0 && firstDurationSec > 0 && Math.abs(gapSec) >= firstDurationSec - 1
}

/** Offsets from UTC, and so starts in a wrong time zone, are off by these minutes of an hour. */
const TIME_ZONE_MINUTES = [0, 30, 45]
/** Smaller shifts are left out: short pieces of equal length often follow each other that closely. */
const MIN_TIME_ZONE_SHIFT_SEC = 60 * 60
const MAX_TIME_ZONE_SHIFT_SEC = 14 * 60 * 60

/** Activities this long are rare, and a device that was never stopped makes such records too. */
const LONG_RECORD_SEC = 12 * 60 * 60
const LONGEST_EVENT_SEC = 14 * 24 * 60 * 60
/** Slower than any ultra-long event, rests included. */
const SLOWEST_EVENT_MPS = 1 / 3.6

/** Whether a very long record is not one activity, such as a watch that ran for days. */
function isBrokenRecord(workout: any): boolean {
  const { durationSec, distanceMeters } = workout
  if (!(durationSec > LONG_RECORD_SEC)) return false
  return (
    durationSec > LONGEST_EVENT_SEC || !((distanceMeters ?? 0) / durationSec >= SLOWEST_EVENT_MPS)
  )
}

/** By how much a copy has to be longer, in time and in distance, to have more of the activity. */
const CUT_SHORT_FACTOR = 1.1
/** A longer copy that got this much faster has something else in it, such as the drive home. */
const CUT_SHORT_MAX_SPEED_FACTOR = 1.25

/** Workouts logged before can hold our estimate as their load without `tssEstimate` naming it. */
const ESTIMATES_NAMED_SINCE = new Date('2026-12-25T00:00:00Z')

/**
 * The load that the athlete corrected, even to 0, on a copy which was visible until now, for the
 * workout that takes its place. One that has a corrected load itself keeps it.
 */
export function findCorrectedLoad(winner: any, copies: any[]) {
  if (hasEditedTss(winner)) return null
  // An earlier merge can have filled a logged workout with the load of a copy, without a mark
  const isFilled = (w: any) =>
    !w.manuallyEditedFields?.includes('tss') &&
    [winner, ...copies].some((copy) => copy !== w && copy.tss === w.tss && !hasEditedTss(copy))
  const isMaybeEstimate = (w: any) =>
    !w.manuallyEditedFields?.includes('tss') && w.createdAt < ESTIMATES_NAMED_SINCE
  const corrected = copies.find(
    (w) =>
      !w.isDuplicate &&
      hasEditedTss(w) &&
      !isFilled(w) &&
      !isMaybeEstimate(w) &&
      !isCutShort(w, winner)
  )
  if (!corrected) return null
  return {
    tss: corrected.tss as number,
    trainingLoad: corrected.trainingLoad as number | null,
    manuallyEditedFields: [
      ...new Set<string>([...(winner.manuallyEditedFields ?? []), 'tss', 'trainingLoad'])
    ]
  }
}

/**
 * Whether `w1` stops clearly before its copy `w2`, such as a device whose battery ran out. Only
 * the time says little, because sources store the moving or the elapsed time.
 */
function isCutShort(w1: any, w2: any): boolean {
  if (w2.source === 'manual' || isBrokenRecord(w2)) return false
  if (!(w1.durationSec > 0 && w1.distanceMeters > 0)) return false
  const time = w2.durationSec / w1.durationSec
  const distance = w2.distanceMeters / w1.distanceMeters
  return (
    time > CUT_SHORT_FACTOR &&
    distance > CUT_SHORT_FACTOR &&
    distance / time <= CUT_SHORT_MAX_SPEED_FACTOR
  )
}

/** Moves a copy that has the whole activity to the front, if the first one was cut short. */
function preferWhole(copies: any[], isCandidate: (copy: any) => boolean = () => true) {
  while (true) {
    const index = copies.findIndex((copy) => isCutShort(copies[0], copy) && isCandidate(copy))
    if (index < 0) return
    copies.unshift(...copies.splice(index, 1))
  }
}

/**
 * Moves the best of several uploads of one recording to the front, if one of them is there. It has
 * to cover the fullest of them. Without the sizes of the recordings the order stays.
 */
function preferBestUpload(copies: any[], isCandidate: (copy: any) => boolean) {
  const [first] = copies
  if (!first.recording) return
  const uploads = copies.filter(
    (copy) => copy === first || (isRepeatedUpload(copy, first) && isCandidate(copy))
  )
  const fullest = uploads.reduce((a, b) => (countSamples(b) > countSamples(a) ? b : a))
  const [best] = uploads
    .filter((copy) => copy === fullest || coversRecording(copy, fullest))
    .sort(compareRepeatedUploads)
  if (best !== first) copies.unshift(...copies.splice(copies.indexOf(best), 1))
}

/** Moves the copy with the fullest recording to the front, if the first one has less of it. */
function preferFullRecording(
  copies: any[],
  isCandidate: (copy: any) => boolean,
  isFuller: (copy: any, first: any) => boolean = hasClearlyMore
) {
  const [first] = copies
  // A sync writes exercises to the workout that they came with
  if (isEditedUpload(first) || first.exercises?.length > 0) return
  // Without distances, isCutShort can't tell
  const isShorter = (copy: any) =>
    !(first.distanceMeters > 0 && copy.distanceMeters > 0) &&
    first.durationSec > copy.durationSec * CUT_SHORT_FACTOR
  const [best] = copies
    .filter(
      (copy) =>
        copy !== first &&
        copy.source !== 'manual' &&
        !isBrokenRecord(copy) &&
        !isCutShort(copy, first) &&
        !isShorter(copy) &&
        (isFuller(copy, first) ||
          // It was preferred before, so it stays
          (first.isDuplicate && first.duplicateOf === copy.id && hasMore(copy, first))) &&
        isCandidate(copy)
    )
    .sort(compareRepeatedUploads)
  if (best) copies.unshift(...copies.splice(copies.indexOf(best), 1))
}

/**
 * Whether two visible workouts would count one activity twice: they overlap for at least half of
 * the shorter one, or one is the other with its start in a wrong time zone. Deduplication keeps
 * such a shifted copy apart when both come from one source. Expects all workouts, because equal
 * pieces of one series are no copies, however long the series is.
 *
 * A broken record that is much longer than `w1` says nothing about the activities it covers.
 */
function countsTwice(w1: any, w2: any, workouts: any[]): boolean {
  const shortest = Math.min(w1.durationSec, w2.durationSec)
  if (!(shortest > 0)) return false
  const [start1, start2] = [w1, w2].map((w) => new Date(w.date).getTime() / 1000) as [
    number,
    number
  ]
  const gap = Math.abs(start1 - start2)
  const overlap =
    Math.min(start1 + w1.durationSec, start2 + w2.durationSec) - Math.max(start1, start2)
  const areTypesSimilar = () => deduplicationService.areTypesSimilar(w1.type, w2.type)
  if (overlap >= shortest / 2) {
    if (isBrokenRecord(w2) && w1.durationSec < w2.durationSec / 2) return false
    // A hand-logged entry often has only an approximate time.
    return (w1.source !== 'manual' && w2.source !== 'manual') || areTypesSimilar()
  }

  const isClose = (a: number, b: number, atLeast: number) =>
    Math.abs(a - b) <= Math.max(atLeast, Math.max(a, b) * 0.01)
  const haveDistances = w1.distanceMeters > 0 && w2.distanceMeters > 0
  // Sources round or trim the start of one ride differently, which needs the distance as evidence.
  const tolerance = haveDistances ? 120 : 60
  if (gap > MAX_TIME_ZONE_SHIFT_SEC + tolerance || !isClose(w1.durationSec, w2.durationSec, 5)) {
    return false
  }
  const sinceFullHour = gap % 3600
  const isTimeZoneShift =
    gap >= MIN_TIME_ZONE_SHIFT_SEC - tolerance &&
    [...TIME_ZONE_MINUTES, 60].some(
      (minutes) => Math.abs(sinceFullHour - minutes * 60) <= tolerance
    )
  if (!isTimeZoneShift || !areTypesSimilar()) return false
  const isSeries = workouts.some((w) => {
    if (w.source !== w1.source || w.source !== w2.source) return false
    const start = new Date(w.date).getTime() / 1000
    return (
      start > Math.min(start1, start2) + shortest / 2 &&
      start < Math.max(start1, start2) - shortest / 2 &&
      isClose(w.durationSec, w1.durationSec, 5)
    )
  })
  if (isSeries) return false

  // Indoor sessions of a round length are common, so without distances the title has to match too.
  if (haveDistances) {
    return isClose(w1.distanceMeters, w2.distanceMeters, 20)
  }
  return sameTitle(w1, w2)
}

/**
 * Whether two visible workouts that count twice also look like one activity. Overlapping times are
 * not enough: one device can record a ride while another one records strength training.
 */
function looksLikeSameActivity(w1: any, w2: any): boolean {
  if (!deduplicationService.areTypesSimilar(w1.type, w2.type)) return false
  if (haveDifferentDistances(w1, w2)) return false
  // Moving and elapsed time can be far apart, which needs the distance as evidence. One logged by
  // hand is only a guess.
  const isMeasured = (w: any) => w.source !== 'manual' && w.distanceMeters > 0
  return strictDurationMatch(w1, w2) || (isMeasured(w1) && isMeasured(w2))
}

function haveSimilarTitles(w1: any, w2: any): boolean {
  if (!w1.title || !w2.title) return false
  const [title1, title2] = [w1.title.toLowerCase(), w2.title.toLowerCase()]
  return title1.includes(title2) || title2.includes(title1)
}

function sameTitle(w1: any, w2: any) {
  const title = (w: any) => w.title?.trim().toLowerCase()
  return Boolean(title(w1)) && title(w1) === title(w2)
}

/** Values that a merge takes over from a copy where the winner has none. */
export const MERGED_VALUE_FIELDS = [
  'tss',
  'trainingLoad',
  'intensity',
  'kilojoules',
  'trimp',
  'averageWatts',
  'maxWatts',
  'normalizedPower',
  'weightedAvgWatts',
  'averageHr',
  'maxHr',
  'averageCadence',
  'maxCadence',
  'averageSpeed',
  'distanceMeters',
  'elevationGain',
  'calories',
  'rpe',
  'feel',
  'description',
  'deviceName'
] as const satisfies Array<keyof Prisma.WorkoutSelect>

/**
 * Exact set of Workout columns read by deduplicationService (grouping, scoring,
 * merging, planned-workout linking, and adherence checks), intentionally omitting
 * large JSON/text blobs (`rawJson`, `aiAnalysis`, `aiAnalysisJson`).
 * Garmin multisport `parentSummaryId` is fetched separately as a narrow scalar.
 */
export const DEDUPLICATE_WORKOUT_SELECT = {
  id: true,
  userId: true,
  source: true,
  externalId: true,
  createdAt: true,
  date: true,
  title: true,
  type: true,
  durationSec: true,
  isDuplicate: true,
  duplicateOf: true,
  separatedFromIds: true,
  plannedWorkoutId: true,
  autoLinkDisabledAt: true,
  manuallyEditedFields: true,
  completenessScore: true,
  tss: true,
  tssEstimate: true,
  trainingLoad: true,
  intensity: true,
  kilojoules: true,
  trimp: true,
  averageWatts: true,
  maxWatts: true,
  normalizedPower: true,
  weightedAvgWatts: true,
  averageHr: true,
  maxHr: true,
  averageCadence: true,
  maxCadence: true,
  averageSpeed: true,
  distanceMeters: true,
  elevationGain: true,
  calories: true,
  rpe: true,
  sessionRpe: true,
  feel: true,
  description: true,
  notes: true,
  notesUpdatedAt: true,
  feedback: true,
  feedbackText: true,
  deviceName: true,
  exercises: {
    select: { id: true }
  },
  oauthApp: {
    select: {
      name: true,
      sourceName: true
    }
  }
} as const satisfies Prisma.WorkoutSelect

/** Totals, which are too low in a copy that was cut short. */
const TOTAL_FIELDS = new Set<string>([
  'tss',
  'trainingLoad',
  'kilojoules',
  'trimp',
  'distanceMeters',
  'elevationGain',
  'calories'
])

/** Largest start difference that areDuplicates accepts. */
const MAX_COPY_START_GAP_MS = 3 * 60 * 60 * 1000
const MAX_WHOLE_GAP_HOURS = 3.05

// Keep input order: it breaks ties between equally good matches, and manual logs can be
// appended in priority order. Each start can match its own time bucket or either neighbour.
function nearbyRecordings(workouts: any[], width = MAX_COPY_START_GAP_MS) {
  const buckets = new Map<number, any[]>()
  const bucket = (w: any) => Math.floor(+new Date(w.date) / width)
  for (const workout of workouts) {
    const key = bucket(workout)
    for (const index of [key - 1, key, key + 1]) {
      const rows = buckets.get(index)
      if (rows) rows.push(workout)
      else buckets.set(index, [workout])
    }
  }
  return (workout: any) => buckets.get(bucket(workout)) ?? []
}

/**
 * Uploads of one recording that were merged before. Which one is visible stays, because it can be
 * the one that the athlete corrected or that has the GPS track, which the score doesn't know.
 */
function isSettledRepeatedUpload(copies: any[]): boolean {
  const [visible, ...others] = copies.filter((w) => !w.isDuplicate)
  return (
    Boolean(visible) &&
    others.length === 0 &&
    copies.every(
      (w) =>
        w.source === 'fit_file' &&
        w.durationSec === visible.durationSec &&
        new Date(w.date).getTime() === new Date(visible.date).getTime() &&
        (w === visible || w.duplicateOf === visible.id)
    )
  )
}

/** Whether the athlete chose to show this workout instead of its copies. */
const isChosenCopy = (workout: any): boolean =>
  !workout.isDuplicate && Boolean(workout.manuallyEditedFields?.includes(CHOSEN_COPY))

const MEASURED_SIZE_FIELDS = ['durationSec', 'distanceMeters']
const MEASURED_FIELDS = ['type', 'date', 'elevationGain', 'calories', ...MEASURED_SIZE_FIELDS]

/**
 * Whether the athlete corrected something that was measured. Such a correction is not moved to
 * another copy, so this one has to stay visible. An entry logged by hand measures nothing.
 */
const isCorrectedCopy = (workout: any, fields = MEASURED_FIELDS): boolean =>
  !workout.isDuplicate &&
  workout.source !== 'manual' &&
  fields.some((field) => workout.manuallyEditedFields?.includes(field))

const hasStreams = (workout: any): boolean =>
  Boolean(workout.streams && (!Array.isArray(workout.streams) || workout.streams.length > 0))

/** The workouts a hidden one is linked to in turn, ending with the visible one if there is one. */
function followDuplicateLinks(workout: any, workoutsById: Map<string, any>): any[] {
  const chain = [workout]
  let current = workout
  while (current.isDuplicate) {
    current = workoutsById.get(current.duplicateOf)
    if (!current || chain.includes(current)) break
    chain.push(current)
  }
  return chain
}

/** Follows duplicate links to the visible workout that stands for this one, if there is one. */
function findVisiblePrimary(workout: any, workoutsById: Map<string, any>): any {
  const last = followDuplicateLinks(workout, workoutsById).at(-1)
  return last.isDuplicate ? undefined : last
}

/**
 * The visible workout at the end of the stored duplicate links. Undefined if there is none: older
 * data has copies that point at each other.
 */
export async function findStoredPrimary(tx: any, workoutId: string): Promise<string | undefined> {
  const visited = new Set<string>()
  let nextId: string | null = workoutId
  while (nextId && !visited.has(nextId)) {
    visited.add(nextId)
    const workout: { isDuplicate: boolean; duplicateOf: string | null } | null =
      await tx.workout.findUnique({
        where: { id: nextId },
        select: { isDuplicate: true, duplicateOf: true }
      })
    if (workout && !workout.isDuplicate) return nextId
    nextId = workout?.duplicateOf ?? null
  }
}

type SeparationCheck = (w1: any, w2: any) => boolean

/** Only a quick repeat of the same draft is strong evidence that the athlete saved it twice. */
function repeatedManualSave(a: any, b: any) {
  return (
    a.title === b.title &&
    a.type === b.type &&
    +new Date(a.date) === +new Date(b.date) &&
    a.durationSec === b.durationSec &&
    a.distanceMeters === b.distanceMeters &&
    Math.abs(+new Date(a.createdAt) - +new Date(b.createdAt)) <= 5 * 60_000
  )
}

/**
 * Pairs of entries that the athlete logged by hand and that only look like copies: without a time,
 * every session of a day is stored at noon. So the same start says nothing, unless both are for one
 * plan or one was saved twice. Entries for two different plans are never copies.
 */
function separateManualLogs(workouts: any[]): Array<[any, any]> {
  const logs = workouts
    .filter((w) => w.source === 'manual')
    .sort((a, b) => +new Date(a.date) - +new Date(b.date))
  const pairs: Array<[any, any]> = []
  for (const [i, first] of logs.entries()) {
    for (let j = i + 1; j < logs.length; j++) {
      const second = logs[j]
      if (+new Date(second.date) - +new Date(first.date) > MAX_COPY_START_GAP_MS) break
      const areSeparate =
        first.plannedWorkoutId && second.plannedWorkoutId
          ? first.plannedWorkoutId !== second.plannedWorkoutId
          : +new Date(first.date) === +new Date(second.date) && !repeatedManualSave(first, second)
      if (areSeparate && deduplicationService.areDuplicates(first, second))
        pairs.push([first, second])
    }
  }
  return pairs
}

// A synthetic noon start cannot decide between two rides. Reserve the strongest
// pairs across the whole window before any recording can claim a weaker match.
function assignManualLogs(logs: any[], recordings: any[], areSeparated: SeparationCheck) {
  const assignments = new Map<string, any>()
  if (!logs.length) return assignments
  const start = (w: any) => +new Date(w.date)
  const sorted = recordings.filter((w) => w.source !== 'manual').sort((a, b) => start(a) - start(b))
  const pairs: Array<{ log: any; recording: any; plan: boolean; title: boolean; gap: number }> = []
  let first = 0
  for (const log of [...logs].sort((a, b) => start(a) - start(b))) {
    while (first < sorted.length && start(sorted[first]) < start(log) - MAX_COPY_START_GAP_MS)
      first++
    for (let i = first; i < sorted.length; i++) {
      const recording = sorted[i]
      if (start(recording) > start(log) + MAX_COPY_START_GAP_MS) break
      if (areSeparated(recording, log) || !deduplicationService.areDuplicates(recording, log))
        continue
      const gap = Math.abs(log.durationSec - recording.durationSec)
      pairs.push({
        log,
        recording,
        gap,
        plan: Boolean(log.plannedWorkoutId && log.plannedWorkoutId === recording.plannedWorkoutId),
        title: strictDurationMatch(log, recording) && sameTitle(log, recording)
      })
    }
  }
  pairs.sort(
    (a, b) =>
      Number(b.plan) - Number(a.plan) ||
      Number(b.title) - Number(a.title) ||
      a.gap - b.gap ||
      Number(sameTitle(b.log, b.recording)) - Number(sameTitle(a.log, a.recording)) ||
      a.log.id.localeCompare(b.log.id) ||
      a.recording.id.localeCompare(b.recording.id)
  )
  const nearby = nearbyRecordings(sorted)
  const taken = new Set<string>()
  for (const { recording, log } of pairs) {
    if (assignments.has(log.id) || taken.has(recording.id)) continue
    assignments.set(log.id, recording)
    taken.add(recording.id)
    // The same session from another source is no second one to assign a log to.
    for (const copy of nearby(recording)) {
      if (
        copy.source !== recording.source &&
        !areSeparated(recording, copy) &&
        deduplicationService.areDuplicates(recording, copy)
      )
        taken.add(copy.id)
    }
  }
  return assignments
}

function strictDurationMatch(a: any, b: any) {
  return (
    Math.abs(a.durationSec - b.durationSec) <=
    Math.max(3 * 60, Math.max(a.durationSec, b.durationSec) * 0.05)
  )
}

/**
 * Tells whether the athlete separated two workouts by hand, or logged them as separate entries. A
 * separation also applies to the copies merged with either of them, so that it cannot be undone
 * through a third workout.
 */
function separationCheck(
  workouts: any[],
  workoutsById: Map<string, any>,
  separateLogs = separateManualLogs(workouts)
): SeparationCheck {
  const separations = [
    ...workouts.flatMap((w) =>
      (w.separatedFromIds ?? []).map((id: string) => [w, workoutsById.get(id)])
    ),
    ...separateLogs
  ]
  if (separations.length === 0) return () => false

  const rootOf = (w: any) => followDuplicateLinks(w, workoutsById).at(-1).id
  const separatedRoots = new Map<string, Set<string>>()
  const add = (from: string, to: string) =>
    separatedRoots.set(from, (separatedRoots.get(from) ?? new Set()).add(to))
  for (const [workout, other] of separations) {
    if (!other) continue
    const [root, otherRoot] = [rootOf(workout), rootOf(other)]
    // They were merged again since.
    if (root === otherRoot) continue
    add(root, otherRoot)
    add(otherRoot, root)
  }
  return (w1, w2) => separatedRoots.get(rootOf(w1))?.has(rootOf(w2)) ?? false
}

/**
 * A group behind a hidden winner adds its copies to a workout that other groups of the run can
 * change too. Together they could join two workouts that the athlete separated (CW-1397), so such a
 * group is left out. The next run knows the new links and compares again.
 */
function leaveOutJoinedSeparations(
  groups: DuplicateGroup[],
  workouts: any[],
  areSeparated: SeparationCheck,
  hasSeparateLogs: boolean
): DuplicateGroup[] {
  if (!hasSeparateLogs && !workouts.some((w) => w.separatedFromIds?.length > 0)) {
    return groups
  }

  // The links as they will be after the groups that are kept
  const after = new Map(workouts.map((w) => [w.id, { ...w }]))
  const rootOf = (id: string) => followDuplicateLinks(after.get(id), after).at(-1).id
  const apply = ({ bestWorkoutId, toDelete, toShow = [], keepWinnerHidden }: DuplicateGroup) => {
    const show = keepWinnerHidden ? toShow : [bestWorkoutId, ...toShow]
    for (const id of show) Object.assign(after.get(id), { isDuplicate: false, duplicateOf: null })
    for (const id of toDelete) {
      Object.assign(after.get(id), { isDuplicate: true, duplicateOf: bestWorkoutId })
    }
  }

  const leftOut = new Set<DuplicateGroup>()
  for (const group of groups) if (!group.keepWinnerHidden) apply(group)
  for (const group of groups) {
    if (!group.keepWinnerHidden) continue
    const winnerRoot = rootOf(group.bestWorkoutId)
    const addedRoots = new Set(group.toDelete.map(rootOf))
    const behindWinner = workouts.filter((w) => rootOf(w.id) === winnerRoot)
    const added = workouts.filter((w) => addedRoots.has(rootOf(w.id)))
    if (added.some((a) => behindWinner.some((b) => areSeparated(a, b)))) leftOut.add(group)
    else apply(group)
  }
  return groups.filter((group) => !leftOut.has(group))
}

/** The values a merge compares or copies, which an import can replace while it is prepared. */
const MERGE_INPUT_SELECT = {
  type: true,
  date: true,
  title: true,
  durationSec: true,
  sessionRpe: true,
  notes: true,
  notesUpdatedAt: true,
  tssEstimate: true,
  ...(Object.fromEntries(MERGED_VALUE_FIELDS.map((field) => [field, true])) as Record<
    (typeof MERGED_VALUE_FIELDS)[number],
    true
  >)
} as const

type MergeInputs = Partial<Pick<Workout, keyof typeof MERGE_INPUT_SELECT>>

/** What is stored now of the values that a workout was read with, where they differ. */
function newerValues(read: MergeInputs, stored: MergeInputs): MergeInputs {
  const fields = Object.keys(MERGE_INPUT_SELECT) as Array<keyof MergeInputs>
  return Object.fromEntries(
    fields
      .filter(
        (field) =>
          read[field] !== undefined &&
          stored[field] !== undefined &&
          read[field]?.valueOf() !== stored[field]?.valueOf()
      )
      .map((field) => [field, stored[field]])
  )
}

/** How often a merge starts again because an import changed its workouts meanwhile. */
const MAX_MERGE_ATTEMPTS = 3

const pickMetrics = (w: any) => (w ? { customMetrics: w.customMetrics } : {})

/** What a merge decides from and the athlete can change by hand while it is prepared. */
async function readManualChoices(db: Pick<Prisma.TransactionClient, 'workout'>, ids: string[]) {
  const workouts = await db.workout.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      plannedWorkoutId: true,
      autoLinkDisabledAt: true,
      manuallyEditedFields: true,
      // Keeps the record of earlier merges when this one adds to it
      customMetrics: true,
      ...MERGE_INPUT_SELECT
    }
  })
  return new Map(workouts.map((w) => [w.id, w]))
}

type ManualChoices = Partial<
  Pick<
    Workout,
    'plannedWorkoutId' | 'autoLinkDisabledAt' | 'manuallyEditedFields' | 'tss' | 'trainingLoad'
  >
>

/**
 * What the athlete corrected, without the link: a merge can move that one. Which copy the athlete
 * chose to show is no correction. The load comes with its value, because a merge copies it.
 */
const editedValues = (w: ManualChoices) =>
  [
    ...(w.manuallyEditedFields ?? [])
      .filter((field) => field !== 'plannedWorkoutId' && field !== CHOSEN_COPY)
      .sort(),
    ...(w.manuallyEditedFields?.includes('tss') ? [w.tss, w.trainingLoad] : [])
  ].join()

const hasSameChoices = (a: ManualChoices, b: ManualChoices) =>
  (a.plannedWorkoutId ?? null) === (b.plannedWorkoutId ?? null) &&
  Boolean(a.autoLinkDisabledAt) === Boolean(b.autoLinkDisabledAt) &&
  ['plannedWorkoutId', CHOSEN_COPY].every(
    (field) =>
      Boolean(a.manuallyEditedFields?.includes(field)) ===
      Boolean(b.manuallyEditedFields?.includes(field))
  ) &&
  editedValues(a) === editedValues(b)

export const deduplicationService = {
  /**
   * Identifies duplicate groups from a list of workouts. Visible workouts that nothing brought
   * together are compared once more, but only from `compareAgainSince` on.
   *
   * With `leaveSettled`, groups from before that date stay as they are, unless a member was imported
   * since, belongs to a multisport activity, or has no visible workout that stands for it. With
   * `onlyDoubled`, only the visible workouts that count twice are found, also where their hidden
   * copies would be grouped in another way.
   */
  findDuplicateGroups(
    allWorkouts: any[],
    {
      compareAgainSince,
      automatic,
      leaveSettled,
      onlyDoubled
    }: {
      compareAgainSince?: Date
      automatic?: boolean
      leaveSettled?: boolean
      onlyDoubled?: boolean
    } = {}
  ): DuplicateGroup[] {
    const groups: DuplicateGroup[] = []
    const processed = new Set<string>()
    const separateLogs = separateManualLogs(allWorkouts)
    // Match recordings with each other before assigning competing manual logs.
    const logIds = new Set(separateLogs.flat().map((w) => w.id))
    const recordings = allWorkouts.filter((w) => !logIds.has(w.id))
    const logs = allWorkouts.filter((w) => logIds.has(w.id))
    const workoutsById = new Map(allWorkouts.map((w) => [w.id, w]))
    const separateOnSync = separationCheck(allWorkouts, workoutsById, separateLogs)
    const assignments = assignManualLogs(logs, recordings, separateOnSync)
    // Only unmatched entries may be offered together for review. Keep different
    // plans and explicit separations apart even when the athlete scans manually.
    const areSeparated =
      automatic === false && logs.length
        ? separationCheck(
            allWorkouts,
            workoutsById,
            separateLogs.filter(
              ([a, b]) =>
                (a.plannedWorkoutId && b.plannedWorkoutId) ||
                assignments.has(a.id) ||
                assignments.has(b.id)
            )
          )
        : separateOnSync
    const priority = new Map([...assignments.keys()].map((id, i) => [id, i]))
    logs.sort((a, b) => (priority.get(a.id) ?? Infinity) - (priority.get(b.id) ?? Infinity))
    const workouts = [...recordings, ...logs]
    const areOfSeparateRecordings = this.separateRecordingsCheck(workouts, assignments)
    const legs = this.assignFitLegs(workouts)
    const incomplete = this.findIncompleteGarminActivities(workouts, legs, areSeparated)
    const { wholeCopyIds, copiesByLeg, legsToShow } = this.findWholeCopies(
      workouts,
      legs,
      areSeparated,
      new Set(incomplete.keys())
    )
    for (const group of incomplete.values()) {
      for (const id of group.wholeCopyIds ?? []) processed.add(id)
      if (group.toDelete.length > 0) groups.push(group)
    }
    // A copy of the whole file is not a copy of any one leg, so it is never matched below.
    for (const id of wholeCopyIds) processed.add(id)
    const copiesToHide = new Set([...legsToShow.keys()].flatMap((id) => copiesByLeg.get(id) ?? []))

    const collect = (
      rows: any[],
      mayJoin: (members: any[], other: any) => boolean,
      isFuller?: (copy: any, first: any) => boolean
    ) => {
      const nearby = nearbyRecordings(rows)
      for (let i = 0; i < rows.length; i++) {
        if (processed.has(rows[i].id)) continue

        const workout = rows[i]
        const duplicates = [workout]
        let uncertain = false
        processed.add(workout.id)

        for (const other of nearby(workout)) {
          if (processed.has(other.id)) continue
          if (Math.abs(+new Date(workout.date) - +new Date(other.date)) > MAX_COPY_START_GAP_MS)
            continue
          const assigned = assignments.get(other.id)
          if (assigned && !duplicates.includes(assigned)) continue

          // Different legs of one file, or their copies, never share a group.
          const otherLeg = legs.get(other.id)
          const isOtherLeg = duplicates.some((member) => {
            const memberLeg = legs.get(member.id)
            return otherLeg && memberLeg && areSameActivityParts(otherLeg, memberLeg)
          })
          if (isOtherLeg) continue
          if (duplicates.some((member) => areSeparated(member, other))) continue

          if (
            this.areDuplicates(assigned ?? workout, other) &&
            !duplicates.some((member) => areOfSeparateRecordings(member, other)) &&
            mayJoin(duplicates, other)
          ) {
            if (automatic === false && duplicates.some((member) => separateOnSync(member, other)))
              uncertain = true
            duplicates.push(other)
            processed.add(other.id)
          }
        }

        const wholeCopies = duplicates.flatMap((w) => copiesByLeg.get(w.id) ?? [])
        const isWholeCopy = (w: any) => wholeCopies.some((copy) => copy.id === w.id)
        duplicates.push(...wholeCopies)
        if (wholeCopies.length === 0 && isSettledRepeatedUpload(duplicates)) continue

        if (duplicates.length > 1) {
          // Calculate scores for all duplicates
          const scoredWorkouts = duplicates.map((w) => {
            // Create a copy with the calculated score
            return {
              ...w,
              completenessScore: this.calculateCompletenessScore(w)
            }
          })

          // Keeping a corrected one must not leave another copy visible beside it. After a correction
          // it can differ from a copy that the others still resemble.
          const isVisibleElsewhere = (w: any) => {
            const primary = findVisiblePrimary(w, workoutsById)
            return primary && !duplicates.includes(primary)
          }
          const hasCopyOutside =
            duplicates.some((w) => isCorrectedCopy(w)) &&
            (duplicates.some(isVisibleElsewhere) ||
              duplicates.some((w) =>
                nearby(w).some(
                  (other) =>
                    !other.isDuplicate &&
                    !duplicates.includes(other) &&
                    this.areDuplicates(w, other) &&
                    !areSeparated(w, other) &&
                    !areOfSeparateRecordings(w, other)
                )
              ))
          const staysCorrected = (w: any, fields?: string[]) =>
            !hasCopyOutside && isCorrectedCopy(w, fields)

          scoredWorkouts.sort(
            (a, b) =>
              Number(isWholeCopy(a)) - Number(isWholeCopy(b)) ||
              Number(isChosenCopy(b)) - Number(isChosenCopy(a)) ||
              Number(staysCorrected(b)) - Number(staysCorrected(a)) ||
              b.completenessScore - a.completenessScore ||
              // The order of the rows can change, and equal copies would then swap on each sync
              Number(a.isDuplicate) - Number(b.isDuplicate) ||
              a.id.localeCompare(b.id)
          )

          // Parts of a multisport activity are shorter than a copy of several parts, so they are left
          // out here, like merges that were settled before or point to a workout outside the group.
          const mostDataId = scoredWorkouts[0].id
          const settledId = findVisiblePrimary(scoredWorkouts[0], workoutsById)?.id
          const isLeg = duplicates.some((w) => legs.has(w.id))
          const isChosen = isChosenCopy(scoredWorkouts[0])
          if (!isLeg && !isChosen && (!settledId || duplicates.some((w) => w.id === settledId))) {
            // Unless the athlete says how long it was
            if (!staysCorrected(scoredWorkouts[0], MEASURED_SIZE_FIELDS)) {
              preferWhole(
                scoredWorkouts,
                (w) => findVisiblePrimary(workoutsById.get(w.id), workoutsById)?.id !== mostDataId
              )
            }
            const groupIds = new Set(scoredWorkouts.map((w) => w.id))
            // Neither one that was merged elsewhere, nor one that was merged into the first
            const isFree = (w: any) => {
              const primaryId = findVisiblePrimary(workoutsById.get(w.id), workoutsById)?.id
              return !primaryId || (groupIds.has(primaryId) && primaryId !== scoredWorkouts[0].id)
            }
            if (!staysCorrected(scoredWorkouts[0])) {
              preferBestUpload(scoredWorkouts, isFree)
              preferFullRecording(scoredWorkouts, isFree, isFuller)
            }
          }

          const bestWorkout = scoredWorkouts[0]
          // The user may have merged the winner into a workout that is not in this group.
          // A link through a whole copy that gets hidden does not count: this part must show again.
          const primary = findVisiblePrimary(bestWorkout, workoutsById)
          const keepWinnerHidden =
            Boolean(primary) &&
            !scoredWorkouts.some((w) => w.id === primary.id) &&
            !followDuplicateLinks(bestWorkout, workoutsById).some((w) => copiesToHide.has(w))
          const toShow = duplicates
            .flatMap((w) => legsToShow.get(w.id) ?? [])
            .filter((id) => !scoredWorkouts.some((w) => w.id === id))
          const toDelete = scoredWorkouts
            .slice(1)
            .filter(
              (w) =>
                !keepWinnerHidden ||
                findVisiblePrimary(w, workoutsById) !== primary ||
                (toShow.length > 0 && isWholeCopy(w))
            )
            .map((w) => w.id)

          // Filter out groups where all 'toDelete' are ALREADY duplicates of 'bestWorkout'
          // This prevents re-surfacing resolved groups in the UI
          // A hidden winner is not resolved: merging the group makes it visible again.
          // A chosen or corrected one without a recording still has to get the one of a copy.
          const needsRecording =
            (isChosen || staysCorrected(bestWorkout)) &&
            !hasStreams(bestWorkout) &&
            scoredWorkouts.some(
              (w) => hasStreams(w) && !isWholeCopy(w) && !isCutShort(w, bestWorkout)
            )
          const alreadyResolved = keepWinnerHidden
            ? toDelete.length === 0
            : !bestWorkout.isDuplicate &&
              scoredWorkouts
                .slice(1)
                .every((w) => w.isDuplicate && w.duplicateOf === bestWorkout.id) &&
              toShow.length === 0 &&
              !needsRecording

          if (!alreadyResolved) {
            groups.push({
              ...(uncertain ? { uncertain: true } : {}),
              workouts: scoredWorkouts,
              bestWorkoutId: bestWorkout.id,
              toDelete,
              ...(keepWinnerHidden ? { keepWinnerHidden } : {}),
              ...(wholeCopies.length > 0 ? { wholeCopyIds: wholeCopies.map((w) => w.id) } : {}),
              ...(toShow.length > 0 ? { toShow } : {})
            })
          }
        }
      }
    }
    if (!onlyDoubled) collect(workouts, () => true)

    // A hidden copy that resembles only one of two visible workouts can claim that one above, so
    // that the two are never compared. Their copies can hide the evidence against it, so these have
    // to overlap as well. The parts of a multisport activity are left to the first pass. What a group
    // changes, also behind a hidden winner, waits for the next run, which knows the new links.
    const grouped = new Set(
      groups.flatMap((g) => [
        ...g.workouts.map((w) => w.id),
        ...(g.toShow ?? []),
        ...(g.keepWinnerHidden
          ? [findVisiblePrimary(workoutsById.get(g.bestWorkoutId), workoutsById)?.id]
          : [])
      ])
    )
    const left = workouts.filter(
      (w) =>
        !w.isDuplicate &&
        !grouped.has(w.id) &&
        !wholeCopyIds.has(w.id) &&
        !legs.has(w.id) &&
        (!compareAgainSince || new Date(w.date) >= compareAgainSince)
    )
    for (const { id } of left) processed.delete(id)
    const firstCount = groups.length
    collect(
      left,
      (members, other) =>
        members.every(
          (w) =>
            looksLikeSameActivity(w, other) &&
            countsTwice(w, other, workouts) &&
            countsTwice(other, w, workouts)
        ),
      hasMore
    )
    for (const group of groups.slice(firstCount)) group.comparedAgain = true

    // A corrected sport or a new rule would otherwise regroup years of history unseen (CW-1541).
    // A multisport activity or its parts can arrive or be read again later, so these never settle.
    const isSettled = ({ workouts: members, toShow = [] }: DuplicateGroup) =>
      [...members.map((w) => w.id), ...toShow].every((id) => {
        const w = workoutsById.get(id)
        return (
          !legs.has(id) &&
          !wholeCopyIds.has(id) &&
          !w.rawJson?.isParent &&
          new Date(w.date) < compareAgainSince! &&
          new Date(w.createdAt) < compareAgainSince! &&
          findVisiblePrimary(w, workoutsById)
        )
      })
    const wanted = groups.filter(
      (group) =>
        (!onlyDoubled || group.comparedAgain) &&
        !(leaveSettled && compareAgainSince && isSettled(group))
    )
    return leaveOutJoinedSeparations(wanted, workouts, areSeparated, separateLogs.length > 0)
  },

  /**
   * Plans the repair of hidden workouts that no visible workout stands for, and of separate
   * recordings that an earlier version of `areDuplicates` merged. Expects all workouts of one
   * athlete. Links that no version would have made on its own are taken as made by hand and kept.
   */
  planDuplicateRepair(workouts: any[]): DuplicateRepairPlan {
    const workoutsById = new Map(workouts.map((w) => [w.id, w]))
    const families = new Map<string, any[]>()
    for (const workout of workouts) {
      if (!workout.isDuplicate) continue
      const end = followDuplicateLinks(workout, workoutsById).at(-1)
      // Every member of a cycle ends at another one, so name the cycle after its smallest id.
      const key = followDuplicateLinks(end, workoutsById)
        .map((w) => w.id)
        .sort()[0]
      families.set(key, [...(families.get(key) ?? []), workout])
    }

    const issues: DuplicateRepairPlan['issues'] = []
    for (const members of families.values()) {
      const end = followDuplicateLinks(members[0], workoutsById).at(-1)
      const core = followDuplicateLinks(end, workoutsById)
      const merged = [...core]
      for (const known of merged) {
        merged.push(...members.filter((w) => !merged.includes(w) && this.lookAlike(known, w)))
      }

      let issue: HiddenWorkoutIssue
      if (end.isDuplicate) {
        if (!end.duplicateOf) issue = 'no_link'
        else issue = workoutsById.has(end.duplicateOf) ? 'cycle' : 'foreign_link'
      } else {
        const hasSeparateRecordings = merged.some((w1) =>
          merged.some((w2) => !isSameFitFile(w1, w2) && areSeparateRecordings(w1, w2))
        )
        if (!hasSeparateRecordings) continue
        issue = 'separate_recording'
      }
      issues.push(...merged.filter((w) => w.isDuplicate).map((w) => ({ id: w.id, issue })))
    }
    if (issues.length === 0) return { issues, merges: [], toShow: [], held: [] }

    // Group again as if these had never been hidden.
    const affectedIds = new Set(issues.map(({ id }) => id))
    const reset = workouts.map((w) =>
      affectedIds.has(w.id)
        ? { ...w, isDuplicate: false, duplicateOf: null, storedDuplicateOf: w.duplicateOf }
        : w
    )
    const resetById = new Map(reset.map((w) => [w.id, w]))
    const alone = new Set(affectedIds)
    const merges: DuplicateGroup[] = []
    for (const group of this.findDuplicateGroups(reset)) {
      const affected = group.workouts.filter((w) => affectedIds.has(w.id))
      if (affected.length === 0) continue
      for (const w of affected) alone.delete(w.id)

      // Copies that already have a visible workout keep it, and the others join them.
      const settled = group.workouts.filter((w) => {
        const primary = findVisiblePrimary(resetById.get(w.id), resetById)
        return !affectedIds.has(w.id) && !affected.some((a) => a.id === primary?.id)
      })
      const target = settled.find((w) => !w.isDuplicate) ?? settled[0]
      if (!target || group.wholeCopyIds) {
        const isDone =
          !group.toShow &&
          !workoutsById.get(group.bestWorkoutId).isDuplicate &&
          group.toDelete.every((id) => workoutsById.get(id).duplicateOf === group.bestWorkoutId)
        if (!isDone) merges.push(group)
        continue
      }
      const toLink = affected.filter((w) => workoutsById.get(w.id).duplicateOf !== target.id)
      if (toLink.length === 0) continue
      merges.push({
        workouts: [target, ...toLink],
        bestWorkoutId: target.id,
        toDelete: toLink.map((w) => w.id),
        ...(target.isDuplicate ? { keepWinnerHidden: true } : {})
      })
    }

    return {
      issues,
      ...this.holdDoubles(resetById, affectedIds, merges, [...alone])
    }
  },

  /**
   * Takes the steps out of a repair that would show an activity next to a visible copy of it.
   * `resetById` has all workouts, the affected ones without their old links.
   */
  holdDoubles(
    resetById: Map<string, any>,
    affectedIds: Set<string>,
    merges: DuplicateGroup[],
    toShow: string[]
  ): Pick<DuplicateRepairPlan, 'merges' | 'toShow' | 'held'> {
    const wasHidden = (id: string) => affectedIds.has(id) || resetById.get(id).isDuplicate
    const steps = [
      ...merges.map((group) => ({
        group,
        shown: [
          ...(group.keepWinnerHidden ? [] : [group.bestWorkoutId]),
          ...(group.toShow ?? [])
        ].filter(wasHidden),
        hides: group.toDelete
      })),
      ...toShow.map((id) => ({ group: undefined, shown: [id], hides: [] as string[] }))
    ]
    // If two steps double each other, the one that shows more data wins.
    const scores = new Map(
      steps.map((step) => [
        step,
        Math.max(...step.shown.map((id) => this.calculateCompletenessScore(resetById.get(id))), 0)
      ])
    )
    // A broken record comes last, so that it never appears next to an activity it covers.
    const showsBrokenRecord = (step: { shown: string[] }) =>
      Number(step.shown.some((id) => isBrokenRecord(resetById.get(id))))
    const bestFirst = [...steps].sort(
      (a, b) => showsBrokenRecord(a) - showsBrokenRecord(b) || scores.get(b)! - scores.get(a)!
    )

    const shownIds = new Set(steps.flatMap((step) => step.shown))
    const visibleIds = [...resetById.keys()].filter((id) => !wasHidden(id))
    // A separation also applies to the copies that a step brings together.
    const copiesOf = new Map(
      merges.flatMap((group) => group.workouts.map((w) => [w.id as string, group.workouts]))
    )
    const isSeparated = separationCheck([...resetById.values()], resetById)
    const areSeparated = (w1: any, w2: any) =>
      (copiesOf.get(w1.id) ?? [w1]).some((a) =>
        (copiesOf.get(w2.id) ?? [w2]).some((b) => isSeparated(a, b))
      )

    const all = [...resetById.values()].map((workout) => ({
      workout,
      start: new Date(workout.date).getTime() / 1000
    }))
    const startById = new Map(all.map(({ workout, start }) => [workout.id, start]))
    const candidateIds = new Set([...visibleIds, ...shownIds])
    const doubles = new Map(
      [...shownIds].map((id) => {
        const workout = resetById.get(id)
        const nearby = all
          .filter(({ workout: w, start }) => {
            const gap = Math.abs(start - startById.get(id)!)
            return (
              gap <= Math.max(MAX_TIME_ZONE_SHIFT_SEC + 120, w.durationSec, workout.durationSec)
            )
          })
          .map(({ workout: w }) => w)
        const ids = nearby
          .filter(
            (w) =>
              w.id !== id &&
              candidateIds.has(w.id) &&
              countsTwice(workout, w, nearby) &&
              !areSeparated(workout, w)
          )
          .map((w) => w.id as string)
        return [id, ids]
      })
    )

    // Without a held step the workouts it would hide stay visible, so check the others again.
    const held: string[] = []
    let remaining = bestFirst
    while (true) {
      const hidden = new Set(remaining.flatMap((step) => step.hides))
      const visible = new Set(visibleIds.filter((id) => !hidden.has(id)))
      const blocked = remaining.find((step) => {
        if (step.shown.some((id) => doubles.get(id)!.some((other) => visible.has(other)))) {
          return true
        }
        for (const id of step.shown) visible.add(id)
        return false
      })
      if (!blocked) break
      held.push(...blocked.shown)
      remaining = remaining.filter((step) => step !== blocked)
    }

    const left = steps.filter((step) => remaining.includes(step))
    return {
      merges: left.flatMap((step) => step.group ?? []),
      toShow: left.flatMap((step) => (step.group ? [] : step.shown)),
      held
    }
  },

  /** Whether another copy of this workout was unlinked from its plan by the athlete. */
  hasUnlinkedCopy(workouts: any[], workoutId: string): boolean {
    return this.hasCopy(workouts, workoutId, (w) => Boolean(w.autoLinkDisabledAt))
  },

  /**
   * Whether such a copy of this workout exists. Copies are the workouts already merged with it and
   * those that deduplication would merge with it.
   */
  hasCopy(workouts: any[], workoutId: string, matches: (copy: any) => boolean): boolean {
    const workout = workouts.find((w) => w.id === workoutId)
    const wanted = workouts.filter((w) => w.id !== workoutId && matches(w))
    if (!workout || wanted.length === 0) return false

    // Merged copies that need no further merging are in no group.
    const rootOf = (w: any) => (w.isDuplicate && w.duplicateOf) || w.id
    if (wanted.some((w) => rootOf(w) === rootOf(workout))) return true

    const group = this.findDuplicateGroups(workouts).find((g) =>
      g.workouts.some((w) => w.id === workoutId)
    )
    return Boolean(group?.workouts.some((w) => wanted.some(({ id }) => id === w.id)))
  },

  /**
   * Maps each part of a multisport activity to itself, and each workout that resembles some
   * of those parts to the best match: the same sport first, then the closest start.
   */
  assignFitLegs(workouts: any[]): Map<string, any> {
    const splitActivities = findSplitActivities(workouts)
    const legs = workouts.filter((w) => splitActivities.has(splitActivityId(w)))
    const assigned = new Map<string, any>(legs.map((leg) => [leg.id, leg]))
    if (legs.length === 0) return assigned
    const nearby = nearbyRecordings(legs)

    for (const workout of workouts) {
      if (assigned.has(workout.id)) continue

      const best = this.findBestMatch(workout, nearby(workout))
      if (best) assigned.set(workout.id, best)
    }

    return assigned
  },

  /** The candidate a workout is most likely a copy of: the same sport first, then the closest start. */
  findBestMatch(workout: any, candidates: any[]): any {
    return candidates
      .filter((candidate) => this.areDuplicates(candidate, workout))
      .map((candidate) => ({
        candidate,
        otherSport: this.areTypesSimilar(candidate.type, workout.type) ? 0 : 1,
        startGap: Math.abs(new Date(candidate.date).getTime() - new Date(workout.date).getTime())
      }))
      .sort((a, b) => a.otherSport - b.otherSport || a.startGap - b.startGap)[0]?.candidate
  },

  /**
   * Tells whether two workouts are, or are copies of, separate recordings of one source. A copy
   * from another provider can resemble several of them and belongs to its best match only, so that
   * it does not bring them together. The same goes for one that names no sport and resembles
   * recordings of two different sports.
   */
  separateRecordingsCheck(workouts: any[], assignments = new Map<string, any>()): SeparationCheck {
    const startOf = (w: any) => new Date(w.date).getTime()
    const sorted = [...workouts].sort((a, b) => startOf(a) - startOf(b))
    const indexById = new Map(sorted.map((w, index) => [w.id, index]))
    const recordingsById = new Map<string, Map<string, any>>()

    /** For each source, the workout that is this one or its best match. */
    const recordingsOf = (workout: any) => {
      const known = recordingsById.get(workout.id)
      if (known) return known

      const nearbyBySource = new Map<string, any[]>()
      for (const step of [-1, 1]) {
        for (let i = indexById.get(workout.id)! + step; sorted[i]; i += step) {
          if (Math.abs(startOf(sorted[i]) - startOf(workout)) > MAX_COPY_START_GAP_MS) break
          const { source } = sorted[i]
          nearbyBySource.set(source, [...(nearbyBySource.get(source) ?? []), sorted[i]])
        }
      }
      const recordings = new Map<string, any>()
      // An assigned log has the copies of its recording: its own start may be made up.
      const assigned = assignments.get(workout.id)
      for (const [source, nearby] of nearbyBySource) {
        const best = this.findBestMatch(assigned ?? workout, nearby)
        if (best) recordings.set(source, best)
      }
      if (assigned) recordings.set(assigned.source, assigned)
      recordings.set(workout.source, workout)
      recordingsById.set(workout.id, recordings)
      return recordings
    }

    /** The workout that tells the sport: its best match, if it names none itself. */
    const sportSourceOf = (workout: any) => {
      if (ownSport(workout.type)) return workout
      const copies = [...recordingsOf(workout).values()].filter((w) => w !== workout)
      return assignments.get(workout.id) ?? this.findBestMatch(workout, copies) ?? workout
    }

    return (w1, w2) => {
      if (areOtherSportsApart(sportSourceOf(w1), sportSourceOf(w2))) return true
      const others = recordingsOf(w2)
      return [...recordingsOf(w1)].some(
        ([source, recording]) =>
          others.has(source) && areSeparateRecordings(recording, others.get(source))
      )
    }
  },

  /**
   * Garmin activities of several sports whose parts did not all arrive yet. The whole stays visible
   * and hides the parts, which count again once they cover it (see `legsToShow`). The parts are
   * whole copies here in the sense that no value of theirs may go to the whole.
   */
  findIncompleteGarminActivities(
    workouts: any[],
    legByWorkout: Map<string, any>,
    areSeparated: SeparationCheck
  ): Map<string, DuplicateGroup> {
    const workoutsById = new Map(workouts.map((w) => [w.id, w]))
    const groups = new Map<string, DuplicateGroup>()
    const splitActivities = findSplitActivities(workouts)
    if (!splitActivities.size) return groups
    const parents = garminParents(workouts)
    if (!parents.size) return groups

    const legsByActivity = Map.groupBy(workouts, splitActivityId)
    const membersByActivity = Map.groupBy(workouts, (w) => {
      const leg = legByWorkout.get(w.id)
      return leg && splitActivityId(leg)
    })
    for (const activityId of splitActivities) {
      const parent = parents.get(activityId)
      if (!parent) continue
      const legs = legsByActivity.get(activityId)!
      legs.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      if (legs.length < 2 || coverGarminParent(legs, parent)) continue

      const members = (membersByActivity.get(activityId) ?? []).filter(
        (w) => w !== parent && !this.isCopyOfWhole(w, parent, legs)
      )
      const primary = findVisiblePrimary(parent, workoutsById)
      // Merged into one of its parts before, or kept apart by the athlete
      if (parent.isDuplicate && (!primary || members.includes(primary))) continue
      if (members.some((w) => areSeparated(parent, w))) continue

      const toDelete = members
        .filter(
          (w) => !w.isDuplicate || findVisiblePrimary(w, workoutsById) !== (primary ?? parent)
        )
        .map((w) => w.id)
      groups.set(activityId, {
        workouts: [parent, ...members],
        bestWorkoutId: parent.id,
        toDelete,
        wholeCopyIds: members.map((w) => w.id),
        ...(parent.isDuplicate ? { keepWinnerHidden: true } : {})
      })
    }
    return groups
  },

  /**
   * Finds workouts that cover all legs of a multisport activity at once. `copiesByLeg` attaches them to
   * the first leg, so that they get hidden while the legs stay. `legsToShow` lists, under the same
   * leg, the legs that are hidden behind one of those copies. It has no entry for a file whose legs
   * were all merged into one visible workout, because each part then counts once already.
   */
  findWholeCopies(
    workouts: any[],
    legByWorkout: Map<string, any>,
    areSeparated: SeparationCheck = () => false,
    incompleteActivities = new Set<string>()
  ) {
    const wholeCopyIds = new Set<string>()
    const copiesByLeg = new Map<string, any[]>()
    const legsToShow = new Map<string, string[]>()
    const workoutsById = new Map(workouts.map((w) => [w.id, w]))
    const splitActivities = findSplitActivities(workouts)
    if (!splitActivities.size) return { wholeCopyIds, copiesByLeg, legsToShow }

    const parents = garminParents(workouts)
    const legsByActivity = Map.groupBy(workouts, splitActivityId)
    const allLegIds = new Set(
      workouts.filter((w) => splitActivities.has(splitActivityId(w))).map((w) => w.id)
    )
    const nearby = nearbyRecordings(workouts, MAX_WHOLE_GAP_HOURS * 3600000)
    const order = new Map(workouts.map((w, index) => [w, index]))

    for (const activityId of splitActivities) {
      if (incompleteActivities.has(activityId)) continue
      const legs = legsByActivity.get(activityId)!
      if (legs.length < 2) continue
      legs.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())

      const parent = parents.get(activityId)
      // A Garmin parent may start at a different time from the first leg. Its copies qualify
      // against either start, in the same order as the original recordings.
      const candidates = parent
        ? [...new Set([...nearby(legs[0]), ...nearby(parent)])].sort(
            (a, b) => order.get(a)! - order.get(b)!
          )
        : nearby(legs[0])
      const wholeCopies = candidates.filter(
        (w) =>
          !allLegIds.has(w.id) &&
          !wholeCopyIds.has(w.id) &&
          (w === parent || this.isCopyOfWhole(w, parent, legs) || this.coversAllLegs(w, legs))
      )
      for (const copy of wholeCopies) wholeCopyIds.add(copy.id)
      const copies = wholeCopies.filter((copy) => !legs.some((leg) => areSeparated(copy, leg)))
      if (copies.length === 0) continue
      const copyIds = new Set(copies.map((copy) => copy.id))

      // The links may lead through other copies, but not through another leg or a copy of one.
      const primary = findVisiblePrimary(legs[0], workoutsById)
      const isMerged =
        Boolean(primary) &&
        (copyIds.has(primary.id) || !legByWorkout.has(primary.id)) &&
        legs.every((leg) => {
          const links = followDuplicateLinks(leg, workoutsById).slice(1)
          return links.at(-1) === primary && !links.some((w) => allLegIds.has(w.id))
        })
      if (isMerged) {
        const others = copies.filter((copy) => findVisiblePrimary(copy, workoutsById) !== primary)
        if (others.length > 0) copiesByLeg.set(legs[0].id, others)
        continue
      }

      copiesByLeg.set(legs[0].id, copies)
      legsToShow.set(
        legs[0].id,
        legs.filter((leg) => leg.isDuplicate && copyIds.has(leg.duplicateOf)).map((leg) => leg.id)
      )
    }

    return { wholeCopyIds, copiesByLeg, legsToShow }
  },

  /** Whether a workout is another provider's copy of the activity that Garmin sent as the whole. */
  isCopyOfWhole(workout: any, parent: any, legs: any[]): boolean {
    if (!parent || workout.source === 'garmin') return false
    const durationGap = Math.abs(workout.durationSec - parent.durationSec)
    return (
      durationGap <= Math.max(3 * 60, parent.durationSec * 0.05) &&
      legs.every((leg) => durationGap < Math.abs(workout.durationSec - leg.durationSec)) &&
      this.areDuplicates(parent, workout)
    )
  },

  /** Whether a workout matches the whole of a split file, and not just one of its legs. */
  coversAllLegs(workout: any, legs: any[]): boolean {
    const startOf = (w: any) => new Date(w.date).getTime()
    const startGap = Math.abs(startOf(workout) - startOf(legs[0]))
    const gapInHours = startGap / (60 * 60 * 1000)
    const isTimezoneShift =
      workout.source !== 'fit_file' &&
      gapInHours >= 0.95 &&
      gapInHours <= MAX_WHOLE_GAP_HOURS &&
      Math.abs(gapInHours - Math.round(gapInHours)) < 5 / 60
    if (startGap >= 10 * 60 * 1000 && !isTimezoneShift) return false

    // A copy of a later leg can be as long as all legs together, but it starts and ends with that leg.
    const startsWithLaterLeg = legs
      .slice(1)
      .some(
        (leg) =>
          Math.abs(startOf(workout) - startOf(leg)) <= Math.min(startGap, 60 * 1000) &&
          Math.abs(workout.durationSec - leg.durationSec) <= leg.durationSec * 0.1 &&
          this.areDuplicates(leg, workout)
      )
    if (!isTimezoneShift && startsWithLaterLeg) return false

    // A shifted or hand-logged time is weak evidence, so the sport must fit as well.
    if (
      (isTimezoneShift || workout.source === 'manual') &&
      !/multi|triathlon|duathlon|brick/i.test(workout.type || '') &&
      !legs.some((leg) => this.areTypesSimilar(leg.type, workout.type))
    ) {
      return false
    }

    // The copy may or may not include the transitions.
    const moving = legs.reduce((sum, leg) => sum + leg.durationSec, 0)
    const elapsed =
      Math.max(...legs.map((leg) => startOf(leg) / 1000 + leg.durationSec)) -
      startOf(legs[0]) / 1000
    const shortest = Math.min(moving, elapsed)
    const longest = Math.max(moving, elapsed)
    const wholeGap = Math.max(shortest - workout.durationSec, workout.durationSec - longest, 0)
    if (wholeGap > Math.max(3 * 60, longest * 0.05)) return false

    return legs.every((leg) => wholeGap < Math.abs(workout.durationSec - leg.durationSec))
  },

  /**
   * Helper to check if two activity types are similar across integrations and localized strings.
   */
  areTypesSimilar(t1?: string | null, t2?: string | null): boolean {
    if (!t1 || !t2) return true

    const type1 = t1.toLowerCase().trim()
    const type2 = t2.toLowerCase().trim()

    if (type1 === type2) return true
    if (type1.includes(type2) || type2.includes(type1)) return true

    const genericTypes = ['other', 'workout', 'uncategorized', 'activity', 'fitness']
    if (genericTypes.includes(type1) || genericTypes.includes(type2)) return true

    const isCategory = (type: string, keywords: string[]) => keywords.some((k) => type.includes(k))

    const cyclingKeywords = ['ride', 'bike', 'cycling', 'cycl', 'velo', 'вело']
    const runningKeywords = ['run', 'running', 'treadmill', 'wheelchair', 'бег']
    const walkingKeywords = ['walk', 'walking', 'hike', 'hiking', 'wheelchair', 'ходьба']
    const gymKeywords = [
      'gym',
      'weight',
      'strength',
      'fitness',
      'calisthenic',
      'crossfit',
      'hyrox',
      'bodyweight',
      'workout',
      'силовая',
      'зал'
    ]
    const swimmingKeywords = ['swim', 'swimming', 'pool', 'плавание']
    const rowingKeywords = ['row', 'rowing', 'kayak', 'canoe', 'paddle', 'гребля']
    const skiingKeywords = ['ski', 'snowboard', 'лыжи']

    if (isCategory(type1, cyclingKeywords) && isCategory(type2, cyclingKeywords)) return true
    if (isCategory(type1, runningKeywords) && isCategory(type2, runningKeywords)) return true
    if (isCategory(type1, walkingKeywords) && isCategory(type2, walkingKeywords)) return true
    if (isCategory(type1, gymKeywords) && isCategory(type2, gymKeywords)) return true
    if (isCategory(type1, swimmingKeywords) && isCategory(type2, swimmingKeywords)) return true
    if (isCategory(type1, rowingKeywords) && isCategory(type2, rowingKeywords)) return true
    if (isCategory(type1, skiingKeywords) && isCategory(type2, skiingKeywords)) return true

    return false
  },

  /**
   * Comparison logic to determine if two workouts are duplicates.
   */
  areDuplicates(w1: any, w2: any): boolean {
    if (areSameActivityParts(w1, w2) || areGarminWholeAndPart(w1, w2)) return false
    if (areSeparateRecordings(w1, w2)) return false
    // Equal lengths are common, so they say nothing about two different sports one after the other.
    if (areOtherSportsApart(w1, w2)) return false
    return this.lookAlike(w1, w2)
  },

  /** Compares start, duration, sport and title, even of workouts known to be separate. */
  lookAlike(w1: any, w2: any): boolean {
    if (isSameFitFile(w1, w2)) return false

    // DEBUG: Check for specific problematic pair
    const debugIds = [
      '7f85cbdc-b95e-4d8a-83bc-b97898ca3376',
      '8f679573-1e60-420d-97e3-8a6c0ab88321'
    ]
    const isDebugPair = debugIds.includes(w1.id) && debugIds.includes(w2.id)

    const timeDiff = Math.abs(new Date(w1.date).getTime() - new Date(w2.date).getTime())

    if (isDebugPair) {
      logger.log(`DEBUG COMPARISON: ${w1.id} (${w1.source}) vs ${w2.id} (${w2.source})`, {
        timeDiff,
        w1Date: w1.date,
        w2Date: w2.date,
        w1Dur: w1.durationSec,
        w2Dur: w2.durationSec,
        w1Type: w1.type,
        w2Type: w2.type
      })
    }

    // With corrected UTC timestamps, workouts should be very close in time.
    // Keep the default window tight and only allow a small timezone-shift fallback
    // when comparing different providers.
    let maxTimeDiff = 30 * 60 * 1000
    const sameSource = w1.source === w2.source

    const diffInHours = timeDiff / (60 * 60 * 1000)
    const diffHoursRemainder = Math.abs(diffInHours - Math.round(diffInHours))

    // Timezone fallback:
    // - only across different providers
    // - only for small whole-hour offsets
    // This avoids collapsing separate same-day workouts from the same source.
    const isTimezoneShiftCandidate =
      !sameSource && diffInHours >= 1 && diffInHours <= 3 && diffHoursRemainder < 5 / 60

    if (isTimezoneShiftCandidate) {
      maxTimeDiff = timeDiff + 1000 // Allow it to pass

      if (isDebugPair) {
        logger.log(
          `Detected potential timezone shift between workouts (${diffInHours.toFixed(2)}h)`,
          {
            w1: { id: w1.id, date: w1.date, source: w1.source },
            w2: { id: w2.id, date: w2.date, source: w2.source }
          }
        )
      }
    }

    if (timeDiff > maxTimeDiff) {
      // Only log if they are somewhat close (e.g. within 2 hours) to avoid log spam for unrelated workouts
      if (timeDiff < 2 * 60 * 60 * 1000) {
        // Reduced log spam
      }
      return false
    }

    const durationDiff = Math.abs(w1.durationSec - w2.durationSec)

    // Dynamic duration tolerance based on activity type and closeness of start time
    // For activities like Skiing/Hiking where moving time vs elapsed time varies greatly, be more lenient
    const isPauseHeavy =
      w1.type?.includes('Ski') ||
      w1.type?.includes('Snowboard') ||
      w1.type?.includes('Hike') ||
      w2.type?.includes('Ski') ||
      w2.type?.includes('Snowboard') ||
      w2.type?.includes('Hike')

    let maxDurationDiff = 5 * 60 // Default 5 mins
    const tenPercent = Math.max(w1.durationSec, w2.durationSec) * 0.1
    maxDurationDiff = Math.max(maxDurationDiff, tenPercent)

    // If start times are very close (< 10 mins), relax duration check significantly
    // This handles cases where one device records "moving time" and another "elapsed time"
    if (timeDiff < 10 * 60 * 1000) {
      if (isPauseHeavy) {
        // For skiing, etc., allow up to 90% difference or 60 mins
        maxDurationDiff = Math.max(60 * 60, Math.max(w1.durationSec, w2.durationSec) * 0.9)
      } else {
        // For others, allow 50% difference or 30 mins
        maxDurationDiff = Math.max(30 * 60, Math.max(w1.durationSec, w2.durationSec) * 0.5)
      }
    }

    if (durationDiff > maxDurationDiff) {
      if (isDebugPair) {
        logger.log(`Duration diff too large: ${durationDiff}s (max: ${maxDurationDiff}s)`, {
          w1: { id: w1.id, duration: w1.durationSec, type: w1.type },
          w2: { id: w2.id, duration: w2.durationSec, type: w2.type }
        })
      }
      return false
    }

    const titleSimilar = haveSimilarTitles(w1, w2)

    const durationMatches = strictDurationMatch(w1, w2)

    const typeSimilar = this.areTypesSimilar(w1.type, w2.type)

    // A hand-logged entry often has only an approximate time, so it must also be the same sport.
    if (!typeSimilar && (w1.source === 'manual' || w2.source === 'manual')) return false

    // For timezone-shift candidates, require stronger evidence than type alone.
    const isDuplicate = isTimezoneShiftCandidate
      ? Boolean(titleSimilar || (typeSimilar && durationMatches))
      : Boolean(titleSimilar || typeSimilar || durationMatches)

    if (isDuplicate && isDebugPair) {
      logger.log(`Detected duplicate workouts:`, {
        w1: { id: w1.id, type: w1.type, source: w1.source, date: w1.date },
        w2: { id: w2.id, type: w2.type, source: w2.source, date: w2.date },
        titleSimilar,
        typeSimilar,
        strictDurationMatch: durationMatches,
        isTimezoneShiftCandidate
      })
    }

    return isDuplicate
  },

  /**
   * Calculates a completeness score to determine the "Best" version of a workout.
   */
  calculateCompletenessScore(workout: any): number {
    let score = 0

    // Prefer manual input or specific sources if reliable
    // But generally trust device data more for metrics
    if (workout.source === 'hevy' || workout.source === 'liftosaur') {
      score += 25 // High trust for strength providers with structured exercises
    } else if (workout.source === 'intervals') {
      score += 15 // Increased trust for Intervals.icu as it often aggregates well
    } else if (workout.source === 'garmin') {
      score += 15 // High trust for Garmin as it's the primary recording device
    } else if (workout.source === 'strava') {
      score += 10
    } else if (workout.source === 'whoop') {
      score += 10 // Whoop is a high quality source
    } else if (workout.source === 'withings') {
      score += 5
    }

    // Check for structured exercises (strong signal for Hevy/Strength)
    if (workout.exercises && workout.exercises.length > 0) {
      score += 50 // Massive boost for actual exercise data
    }

    const isCycling =
      workout.type?.toLowerCase().includes('ride') ||
      workout.type?.toLowerCase().includes('bike') ||
      workout.type?.toLowerCase().includes('cycl') ||
      workout.type?.toLowerCase().includes('вело')
    const isGym =
      workout.type?.toLowerCase().includes('gym') ||
      workout.type?.toLowerCase().includes('strength') ||
      workout.type?.toLowerCase().includes('weight') ||
      workout.type?.toLowerCase().includes('fitness') ||
      workout.type?.toLowerCase().includes('силов')
    const isSwim =
      workout.type?.toLowerCase().includes('swim') || workout.type?.toLowerCase().includes('плав')

    if (isCycling) {
      if (workout.averageWatts && workout.averageWatts > 0) {
        score += 40 // Power is king for cycling
        if (workout.source === 'intervals') score += 10
      }
      if (workout.normalizedPower && workout.normalizedPower > 0) score += 10
      if (workout.tss && workout.tss > 0 && !isEstimatedTSS(workout)) score += 10
    }

    if (isGym && workout.source === 'strava') {
      score += 20
    }

    // HR Data is valuable for all types
    if (workout.averageHr && workout.averageHr > 0) score += 20
    if (workout.maxHr && workout.maxHr > 0) score += 5

    const dist = workout.distanceMeters ?? workout.distance
    if (dist && dist > 0) score += 5

    if (workout.elevationGain && workout.elevationGain > 0) score += 5

    // High value for having streams (time-series data)
    if (hasStreams(workout)) {
      score += 50
    }

    if (workout.trainingLoad && workout.trainingLoad > 0) score += 10
    if (workout.intensity && workout.intensity > 0) score += 5

    if (workout.calories && workout.calories > 0) score += 3

    if (workout.averageSpeed && workout.averageSpeed > 0) score += 3
    if (workout.maxSpeed && workout.maxSpeed > 0) score += 2
    if (workout.averageCadence && workout.averageCadence > 0) score += 5

    // Description might contain user notes
    if (
      (workout.description && workout.description.length > 5) ||
      (workout.notes && workout.notes.length > 5)
    ) {
      score += 5
    }

    return score
  },

  /** Copies of one activity, the one to show first. */
  rankCopies<T extends object>(copies: T[]): T[] {
    const ranked = copies
      .map((copy) => ({ copy, score: this.calculateCompletenessScore(copy) }))
      .sort((a, b) => b.score - a.score)
      .map(({ copy }) => copy)
    preferWhole(ranked)
    return ranked
  },

  /**
   * Find a potential planned workout link for a given workout
   */
  async findProposedLink(workout: any): Promise<any | null> {
    return findMatchingPlannedWorkoutForWorkout(workout)
  },

  /**
   * Executes the merge logic for a duplicate group.
   *
   * The group is computed *before* this call (see `findDuplicateGroups`, invoked
   * once per run from `trigger/deduplicate-workouts.ts`), so by the time the
   * merge transaction runs, any workout it names may already have been deleted —
   * by the user, or by a concurrent dedup/ingest path working the same workouts.
   * That is an expected concurrent-modification outcome, not a failure: the
   * group is skipped so the rest of the batch still merges, and the next run
   * recomputes the group from live rows without the deleted workout.
   */
  async mergeDuplicateGroup(
    group: DuplicateGroup,
    attempt = 1
  ): Promise<MergeDuplicateGroupResult> {
    if (group.toDelete.length === 0) return { deletedCount: 0, keptCount: 1 }

    const memberIds = [group.bestWorkoutId, ...group.toDelete]
    const choices = await readManualChoices(prisma, memberIds)
    for (const workout of group.workouts) {
      const stored = choices.get(workout.id)
      if (!stored) continue
      // The value beside a new correction is not known here.
      if (editedValues(stored) !== editedValues(workout)) {
        return { deletedCount: 0, keptCount: 0, skipped: true }
      }
      // The athlete chose this one since the group was computed
      const isNewChoice =
        stored.manuallyEditedFields?.includes(CHOSEN_COPY) &&
        !workout.manuallyEditedFields?.includes(CHOSEN_COPY)
      if (isNewChoice && workout.id !== group.bestWorkoutId) {
        return { deletedCount: 0, keptCount: 0, skipped: true }
      }
      // An earlier group of the run, or the athlete, can have linked it since.
      const { plannedWorkoutId, autoLinkDisabledAt, manuallyEditedFields } = stored
      Object.assign(workout, { plannedWorkoutId, autoLinkDisabledAt, manuallyEditedFields })
      // Tells which of them had an entry of the athlete first
      Object.assign(workout, pickMetrics(stored))
    }

    // V1-by-design: this relation identifies only a legacy-table donor.
    // V2 donors are selected independently inside the transaction below (CW-643).
    const duplicatesToDelete = await prisma.workout.findMany({
      where: { id: { in: group.toDelete } },
      select: {
        id: true,
        plannedWorkoutId: true,
        manuallyEditedFields: true,
        isDuplicate: true,
        streams: { select: { id: true } }
      }
    })
    const unlinkedDuplicates = await prisma.workout.findMany({
      where: { id: { in: group.toDelete }, autoLinkDisabledAt: { not: null } },
      select: { id: true, autoLinkDisabledAt: true }
    })

    // Get the best workout
    const bestWorkout = group.workouts.find((w) => w.id === group.bestWorkoutId)

    if (!bestWorkout) return { deletedCount: 0, keptCount: 0 }

    // Collect planned workout IDs from duplicates, those of visible ones first: the link of a
    // hidden copy can be out of date. Only the athlete can complete a skipped session.
    const donors = duplicatesToDelete.filter((w) => !unlinkedDuplicates.some((u) => u.id === w.id))
    const plansOf = (copies: typeof donors) => copies.flatMap((w) => w.plannedWorkoutId ?? [])
    const visibleDonors = donors.filter((w) => !w.isDuplicate)
    const plansOfVisible = plansOf(visibleDonors)
    const plansOfHidden = plansOf(donors.filter((w) => w.isDuplicate))
    const planDonor = (planId: string | undefined) => {
      if (!planId) return undefined
      const id = (
        visibleDonors.find((w) => w.plannedWorkoutId === planId) ??
        donors.find((w) => w.plannedWorkoutId === planId)
      )?.id
      return group.workouts.find((w) => w.id === id)
    }
    const isManualPlan = (planId: string) => {
      const donor =
        visibleDonors.find((w) => w.plannedWorkoutId === planId) ??
        donors.find((w) => w.plannedWorkoutId === planId)
      return Boolean(donor?.manuallyEditedFields?.includes('plannedWorkoutId'))
    }
    const plansOfCopies = [...plansOfVisible, ...plansOfHidden]
    const candidatePlanIds = [
      ...new Set<string>([bestWorkout.plannedWorkoutId, ...plansOfCopies].filter(Boolean))
    ]
    // A repair hands over its workouts as if they were visible.
    const hiddenWinner =
      bestWorkout.plannedWorkoutId &&
      !group.keepWinnerHidden &&
      (await prisma.workout.findFirst({
        where: { id: bestWorkout.id, isDuplicate: true },
        select: { id: true }
      }))
    const skippedPlans =
      candidatePlanIds.length > 1 || plansOfHidden.length || hiddenWinner
        ? await prisma.plannedWorkout.findMany({
            where: { id: { in: candidatePlanIds }, completionStatus: 'SKIPPED' },
            select: { id: true }
          })
        : []
    const isSkipped = (id: string) => skippedPlans.some((plan) => plan.id === id)
    const plannedWorkoutIds = plansOfCopies.filter((id) => !isSkipped(id))

    // MERGE LOGIC: Copy missing data from duplicates to best workout
    // The winner may have been hidden as a duplicate by an earlier merge.
    const updates: any = group.keepWinnerHidden ? {} : { isDuplicate: false, duplicateOf: null }

    // A copy of the whole activity would add the values of the other parts to this one.
    const isDonor = (id: string) => !group.wholeCopyIds?.includes(id)
    // Totals and streams of a copy that was cut short would describe a part of the activity.
    const cutShortIds = new Set(
      group.workouts.filter((w) => isDonor(w.id) && isCutShort(w, bestWorkout)).map((w) => w.id)
    )
    const isStreamDonor = (id: string) => isDonor(id) && !cutShortIds.has(id)
    // Nor do the totals of a longer copy fit a workout that the athlete made shorter.
    const hasOtherTotals = (w: any) =>
      cutShortIds.has(w.id) ||
      (isCorrectedCopy(bestWorkout, MEASURED_SIZE_FIELDS) &&
        (isCutShort(bestWorkout, w) ||
          w.durationSec > bestWorkout.durationSec * CUT_SHORT_FACTOR ||
          bestWorkout.durationSec > w.durationSec * CUT_SHORT_FACTOR))
    const fullestDonor = findFullestRecording(
      group.workouts.filter((w) => group.toDelete.includes(w.id) && isStreamDonor(w.id))
    )
    // The winner has another source, so old WHOOP energy has to be converted before it is copied.
    const duplicatesList = group.workouts
      .filter((w) => w.id !== group.bestWorkoutId && isDonor(w.id))
      .map((w) => ({
        ...w,
        ...readWorkoutEnergy(w),
        // An effort score that is refused as a load must not come back through a copy (CW-1408)
        ...Object.fromEntries(refusedEffortFields(w).map((field) => [field, null]))
      }))

    const isMergedCopy = (w: any) => w?.isDuplicate && w.duplicateOf === bestWorkout.id
    const calculatedDonor = duplicatesList.find(
      (w) => w.tss > 0 && !isEstimatedTSS(w) && !hasOtherTotals(w)
    )
    const calculatedTss = calculatedDonor?.tss
    if (
      calculatedTss &&
      !hasEditedTss(bestWorkout) &&
      (!bestWorkout.tss ||
        isEstimatedTSS(bestWorkout) ||
        refusedEffortFields(bestWorkout).includes('tss'))
    ) {
      updates.tss = calculatedTss
    }

    const correctedLoad = findCorrectedLoad(bestWorkout, duplicatesList)
    Object.assign(updates, correctedLoad)
    const isLoadEntered = Boolean(updates.manuallyEditedFields) || hasEditedTss(bestWorkout)

    // Entries behind a winner that stays hidden go to the visible workout, see below
    const ownEntries = findOwnEntries(
      bestWorkout,
      group.keepWinnerHidden ? [] : duplicatesList,
      updates.manuallyEditedFields
    )
    Object.assign(updates, ownEntries.data)

    // An old WHOOP winner is converted too: with a copied value beside it, its energy burned could
    // no longer be told from mechanical work.
    const ownEnergy = readWorkoutEnergy(bestWorkout)
    const isOwnEnergyConverted =
      ownEnergy.calories !== (bestWorkout.calories ?? null) &&
      !bestWorkout.manuallyEditedFields?.includes('calories')
    if (isOwnEnergyConverted) Object.assign(updates, ownEnergy)

    // A provider can empty a value on each sync. Getting it back from a copy that was merged before
    // is no new measurement.
    const measuredBefore = { ...bestWorkout }
    if (updates.tss === calculatedTss && isMergedCopy(calculatedDonor)) {
      measuredBefore.tss = calculatedTss
    }
    let copiedBothLoads = false
    for (const field of MERGED_VALUE_FIELDS) {
      if (updates[field] || field in ownEntries.donors) continue
      if (isLoadEntered && (field === 'tss' || field === 'trainingLoad')) continue
      // A value the athlete cleared stays empty.
      if (bestWorkout.manuallyEditedFields?.includes(field)) continue
      // If best workout is missing this field (null, undefined, or 0 for numbers)
      if (
        (field === 'kilojoules' && isOwnEnergyConverted) ||
        bestWorkout[field] === null ||
        bestWorkout[field] === undefined ||
        bestWorkout[field] === 0 ||
        bestWorkout[field] === ''
      ) {
        // Find a duplicate that has this field
        const donor = duplicatesList.find(
          (w) =>
            w[field] !== null &&
            w[field] !== undefined &&
            w[field] !== 0 &&
            w[field] !== '' &&
            !(TOTAL_FIELDS.has(field) && hasOtherTotals(w))
        )
        if (donor) {
          if (
            field === 'trainingLoad' &&
            donor === calculatedDonor &&
            updates.tss === calculatedTss &&
            !isLoadEntered &&
            !hasEditedTss(donor)
          ) {
            copiedBothLoads = true
          }
          updates[field] =
            bestWorkout.source === 'garmin' &&
            (field === 'averageCadence' || field === 'maxCadence')
              ? workoutCadence(donor, donor[field])
              : donor[field]
          if (isMergedCopy(donor)) {
            measuredBefore[field] = updates[field]
          }
          if (field === 'tss' && isEstimatedTSS(donor)) updates.tssEstimate = donor.tssEstimate
          logger.log(
            `Merging field ${field} from duplicate ${donor.id} to primary ${bestWorkout.id}`
          )
        }
      }
    }

    // Without calories beside it, work in a WHOOP workout would be read as old WHOOP energy.
    if (
      bestWorkout.source === 'whoop' &&
      updates.kilojoules &&
      !(updates.calories ?? bestWorkout.calories)
    ) {
      delete updates.kilojoules
    }

    // An athlete's unlink of any copy applies to the activity as a whole
    const autoLinkDisabledAt =
      bestWorkout.autoLinkDisabledAt ?? unlinkedDuplicates[0]?.autoLinkDisabledAt

    // Special handling for plannedWorkoutId
    let plannedWorkoutToUpdateId: string | null = null
    if (!bestWorkout.plannedWorkoutId) {
      if (group.keepWinnerHidden) {
        // Only the visible workout completes a plan
        if (autoLinkDisabledAt) updates.autoLinkDisabledAt = autoLinkDisabledAt
      } else if (plannedWorkoutIds.length > 0) {
        logger.log(`Transferring planned workout link from duplicate to best workout`, {
          bestWorkoutId: group.bestWorkoutId,
          plannedWorkoutId: plannedWorkoutIds[0]
        })
        updates.plannedWorkoutId = plannedWorkoutIds[0]
        updates.autoLinkDisabledAt = null
        plannedWorkoutToUpdateId = plannedWorkoutIds[0] as string
      } else if (autoLinkDisabledAt) {
        updates.autoLinkDisabledAt = autoLinkDisabledAt
      } else {
        // Use shared logic to find matching planned workout
        const matchingPlanned = await this.findProposedLink(bestWorkout)

        if (matchingPlanned) {
          logger.log(`Found matching unlinked planned workout for ${bestWorkout.id}`, {
            plannedWorkoutId: matchingPlanned.id
          })
          updates.plannedWorkoutId = matchingPlanned.id
          plannedWorkoutToUpdateId = matchingPlanned.id
        }
      }
    } else if (hiddenWinner) {
      // A winner that becomes visible takes over the plan that a visible copy completes, or else
      // completes its own, unless the athlete unlinked the activity.
      const planId = [
        ...plansOfVisible,
        ...(autoLinkDisabledAt ? [] : [bestWorkout.plannedWorkoutId, ...plansOfHidden])
      ].find((id) => !isSkipped(id))
      if (planId) {
        if (planId !== bestWorkout.plannedWorkoutId) updates.plannedWorkoutId = planId
        updates.autoLinkDisabledAt = null
        plannedWorkoutToUpdateId = planId
      } else if (autoLinkDisabledAt || isSkipped(bestWorkout.plannedWorkoutId)) {
        updates.plannedWorkoutId = null
        updates.autoLinkDisabledAt = autoLinkDisabledAt
        Object.assign(
          updates,
          transferredPlanEdits(
            updates.manuallyEditedFields ?? bestWorkout.manuallyEditedFields,
            false
          )
        )
      }
    }
    if (
      plannedWorkoutToUpdateId &&
      (updates.plannedWorkoutId || isManualPlan(plannedWorkoutToUpdateId))
    ) {
      Object.assign(
        updates,
        transferredPlanEdits(
          updates.manuallyEditedFields ?? bestWorkout.manuallyEditedFields,
          isManualPlan(plannedWorkoutToUpdateId)
        )
      )
    }
    const isPlanReplaced = Boolean(
      bestWorkout.plannedWorkoutId && updates.plannedWorkoutId !== undefined
    )

    const plannedWorkoutId =
      updates.plannedWorkoutId === undefined
        ? bestWorkout.plannedWorkoutId
        : updates.plannedWorkoutId
    const isLinked = Boolean(plannedWorkoutId)
    const newlyHidden = group.workouts.filter(
      (w) => group.toDelete.includes(w.id) && !w.isDuplicate
    )
    const displacedPlanIds = [...new Set(newlyHidden.map((w) => w.plannedWorkoutId))]
      .filter((id) => id && (group.keepWinnerHidden || id !== plannedWorkoutId))
      .sort()
    const planForVisible = group.keepWinnerHidden
      ? plannedWorkoutIds.find((id) => displacedPlanIds.includes(id))
      : undefined

    updates.completenessScore = this.calculateCompletenessScore({ ...bestWorkout, ...updates })

    // Execute all database updates in a transaction.
    //
    // No write below uses a nested relation `connect`; they set plain scalar
    // columns (`completed`/`completionStatus`, `workoutId`, `completenessScore`
    // and the merged metric fields, `isDuplicate`/`duplicateOf`) on rows selected
    // by a unique `where` — by `id`, or by the unique `workoutId` on
    // `WorkoutStream`. The one `updateMany` reports a `count` instead of raising
    // when it matches nothing. That is what keeps the `P2025` catch below narrow:
    // with no `connect`, "required record not found" can only mean the row named
    // in the `where` is gone, i.e. the group we were handed is stale.
    //
    // Ordering matters. Steps 2-4 write `bestWorkout.id` into a foreign key, so
    // if the primary workout has been deleted concurrently they fail with a
    // foreign-key violation (`P2003`) — which this catch deliberately does not
    // swallow — rather than the `P2025` that identifies the stale group. Worse,
    // the "does the primary already have streams/exercises?" guards in steps 3
    // and 4 *open* those transfer paths when the primary is gone, because its own
    // `WorkoutStream`/`WorkoutExercise` rows cascade away with it. Step 1
    // therefore runs first and makes the primary's existence a precondition
    // enforced by the `P2025` catch, before anything depends on it. `completenessScore`
    // is derived in memory above, so the transaction holds its connection only for
    // queries. The block resets the only local state it changes, so starting it again is safe.
    let pbTypes: string[] = []
    let clearedMarker: ClearedBackfillMarker | undefined
    let recordHolderId = group.bestWorkoutId
    let hasNewStreams = false
    let hasNewExercises = false
    let isStale = false
    let isOutrun = false
    let isAnalysisOutdated = false
    try {
      await retryTransactionStart(() =>
        prisma.$transaction(async (tx) => {
          await lockUser(tx, bestWorkout.userId)

          // The athlete can have separated two of them since the group was computed, or merged one
          // with a workout outside the group, which would leave both visible, or chosen another one
          // of them to show.
          const separated = await tx.workout.findMany({
            where: { id: { in: memberIds }, separatedFromIds: { hasSome: memberIds } },
            select: { id: true, separatedFromIds: true }
          })
          isStale = separated.some(({ id, separatedFromIds }) => {
            const known = group.workouts.find((w) => w.id === id)?.separatedFromIds ?? []
            return separatedFromIds.some(
              (other) => memberIds.includes(other) && !known.includes(other)
            )
          })
          const hidden = await tx.workout.findMany({
            where: { id: { in: memberIds }, isDuplicate: true },
            select: { id: true, duplicateOf: true }
          })
          for (const { id, duplicateOf } of hidden) {
            const known = group.workouts.find((w) => w.id === id)
            if (duplicateOf === (known?.storedDuplicateOf ?? known?.duplicateOf ?? null)) continue
            const primaryId = await findStoredPrimary(tx, id)
            if (primaryId && primaryId !== group.bestWorkoutId) isStale = true
          }
          const currentChoices = await readManualChoices(tx, memberIds)
          for (const [id, stored] of choices) {
            const current = currentChoices.get(id)
            if (current && !hasSameChoices(stored, current)) isStale = true
          }
          if (isStale) return
          // An import can have replaced a value since the group was read
          isOutrun = false
          for (const workout of group.workouts) {
            const stored = currentChoices.get(workout.id)
            const newer = stored ? newerValues(workout, stored) : {}
            if (Object.keys(newer).length === 0) continue
            // They may be no copies anymore
            if ('type' in newer || 'date' in newer || 'durationSec' in newer) isStale = true
            Object.assign(workout, newer)
            isOutrun = true
          }
          if (isStale || isOutrun) return

          // 1. Update primary workout with merged fields and completeness score.
          //    Kept first so a deleted primary surfaces as P2025 here — see above.
          const transferred = {
            load:
              correctedLoad &&
              duplicatesList.find(
                (w) => !w.isDuplicate && w.tss === correctedLoad.tss && hasEditedTss(w)
              ),
            plan:
              updates.plannedWorkoutId === bestWorkout.plannedWorkoutId
                ? undefined
                : planDonor(updates.plannedWorkoutId as string | undefined)
          }
          const withRecord = (w: any) => ({ ...w, ...pickMetrics(currentChoices.get(w.id)) })
          await tx.workout.update({
            where: { id: group.bestWorkoutId },
            data: {
              ...updates,
              ...mergeRecord(withRecord(bestWorkout), updates, {
                load: transferred.load && withRecord(transferred.load),
                measuredLoad: copiedBothLoads ? withRecord(calculatedDonor) : undefined,
                plan: transferred.plan && withRecord(transferred.plan),
                entries: Object.fromEntries(
                  Object.entries(ownEntries.donors).map(([field, w]) => [field, withRecord(w)])
                )
              })
            }
          })

          // 2. Update planned workout status if linked
          await completeLinkedPlan(tx, plannedWorkoutToUpdateId)

          // 3. Stream Transfer Logic
          let hasMovedStreams = false
          // Check if bestWorkout already has streams in DB to avoid collision
          const existingBestStream = await tx.workoutStream.findUnique({
            where: { workoutId: bestWorkout.id },
            select: { id: true }
          })

          if (!existingBestStream) {
            // Find a donor that has streams
            const donorWithStreams = duplicatesToDelete.find(
              (w) => w.streams && isStreamDonor(w.id)
            )
            if (donorWithStreams) {
              logger.log(
                `Transferring streams from duplicate ${donorWithStreams.id} to best workout ${bestWorkout.id}`
              )
              await tx.workoutStream.update({
                where: { workoutId: donorWithStreams.id },
                data: { workoutId: bestWorkout.id },
                select: { id: true }
              })
              hasMovedStreams = true
            }
          }

          // V2 streams are independent of legacy streams and may exist alone.
          let existingBestStreamV2 = await tx.workoutStreamV2.findUnique({
            where: { workoutId: bestWorkout.id },
            select: { id: true }
          })
          // An import can leave an empty row, which makes room for the recording of a copy.
          const recordedDonor =
            fullestDonor ??
            group.workouts.find(
              (w) => group.toDelete.includes(w.id) && isStreamDonor(w.id) && hasStreams(w)
            )
          if (existingBestStreamV2 && recordedDonor && !hasStreams(bestWorkout)) {
            const hasDonorRow = await tx.workoutStreamV2.findUnique({
              where: { workoutId: recordedDonor.id },
              select: { id: true }
            })
            if (hasDonorRow) {
              // In one statement, because an import can fill the row at any moment
              const deleted = await tx.$executeRaw`
                DELETE FROM "WorkoutStreamV2"
                WHERE "id" = ${existingBestStreamV2.id} AND NOT ${V2_HAS_DATA_SQL}`
              if (deleted > 0) existingBestStreamV2 = null
            }
          }
          if (!existingBestStreamV2) {
            const findDonor = (workoutId: string | { in: string[] }) =>
              tx.workoutStreamV2.findFirst({ where: { workoutId }, select: { id: true } })
            const donorV2 =
              (recordedDonor && (await findDonor(recordedDonor.id))) ||
              (await findDonor({ in: group.toDelete.filter(isStreamDonor) }))
            if (donorV2) {
              await tx.workoutStreamV2.update({
                where: { id: donorV2.id },
                data: { workoutId: bestWorkout.id },
                select: { id: true }
              })
              hasMovedStreams = true
            }
          }
          hasNewStreams = hasMovedStreams && !existingBestStream && !existingBestStreamV2

          // 4. Exercise Transfer Logic
          // Move exercise records if primary has none
          const existingBestExercises = await tx.workoutExercise.count({
            where: { workoutId: bestWorkout.id }
          })

          hasNewExercises = false
          if (existingBestExercises === 0) {
            const donorWithExercises = duplicatesList.find(
              (w) => w.exercises && w.exercises.length > 0
            )
            if (donorWithExercises) {
              logger.log(
                `Transferring exercises from duplicate ${donorWithExercises.id} to best workout ${bestWorkout.id}`
              )
              await tx.workoutExercise.updateMany({
                where: { workoutId: donorWithExercises.id },
                data: { workoutId: bestWorkout.id }
              })
              hasNewExercises = true
            }
          }

          const visibleId = group.keepWinnerHidden && (await findStoredPrimary(tx, bestWorkout.id))
          recordHolderId = visibleId || bestWorkout.id

          // 5. Mark duplicates with both boolean and explicit link
          for (const id of group.toDelete) {
            const fields = currentChoices.get(id)?.manuallyEditedFields
            await tx.workout.update({
              where: { id },
              data: {
                ...(fields?.includes(CHOSEN_COPY) && {
                  manuallyEditedFields: fields.filter((field) => field !== CHOSEN_COPY)
                }),
                isDuplicate: true,
                duplicateOf: group.bestWorkoutId,
                // Copies share the state of the winner, in case one of them replaces it later
                autoLinkDisabledAt: isLinked ? null : autoLinkDisabledAt
              }
            })
          }

          // 6. Records of the copies move to the visible workout. A whole copy also covers the
          //    other parts, so its records are worked out again after the merge.
          //    Only now: until a copy is hidden, a running detection can still store one for it.
          const moved = await tx.personalBest.updateMany({
            where: { workoutId: { in: group.toDelete.filter(isDonor) } },
            data: { workoutId: recordHolderId }
          })
          pbTypes = []
          for (const id of group.wholeCopyIds ?? []) {
            pbTypes.push(...(await pbDetectionService.removeForWorkout(bestWorkout.userId, id, tx)))
          }
          clearedMarker =
            pbTypes.length > 0 || moved.count > 0
              ? await pbDetectionService.clearBackfillMarker(bestWorkout.userId, tx)
              : undefined

          // 7. Parts that were hidden behind a whole copy count again
          if (group.toShow?.length) {
            await tx.workout.updateMany({
              where: { id: { in: group.toShow }, duplicateOf: { in: group.wholeCopyIds } },
              data: { isDuplicate: false, duplicateOf: null }
            })
            const shown = await tx.workout.findMany({
              where: { id: { in: group.toShow }, isDuplicate: false },
              select: { plannedWorkoutId: true }
            })
            for (const { plannedWorkoutId } of shown) {
              await completeLinkedPlan(tx, plannedWorkoutId)
            }
          }

          // A copy hidden behind a hidden winner leaves what the athlete entered to the visible workout
          if (visibleId) {
            const receiver = await tx.workout.findUniqueOrThrow({ where: { id: visibleId } })
            const { data, donors, isAnalyzed } = findOwnEntries(receiver, duplicatesList)
            if (Object.keys(donors).length > 0) {
              const entries = Object.fromEntries(
                Object.entries(donors).map(([field, w]) => [field, withRecord(w)])
              )
              await tx.workout.update({
                where: { id: visibleId },
                data: { ...data, ...mergeRecord(receiver, data, { entries }) }
              })
              if (isAnalyzed) await workoutRepository.markAnalysisOutdated(visibleId, undefined, tx)
            }
          }

          // It leaves its plan to that one as well
          if (planForVisible && visibleId) {
            const visible = await tx.workout.findUnique({
              where: { id: visibleId },
              select: { manuallyEditedFields: true, customMetrics: true }
            })
            const data = {
              plannedWorkoutId: planForVisible,
              ...transferredPlanEdits(visible?.manuallyEditedFields, isManualPlan(planForVisible))
            }
            const { count } = await tx.workout.updateMany({
              where: {
                id: visibleId,
                isDuplicate: false,
                plannedWorkoutId: null,
                autoLinkDisabledAt: null
              },
              data: {
                ...data,
                ...mergeRecord({ ...visible, id: visibleId }, data, {
                  plan: planDonor(planForVisible)
                })
              }
            })
            if (count > 0) await completeLinkedPlan(tx, planForVisible)
          }

          // 8. A plan that only a copy hidden here had completed is planned again
          for (const plannedWorkoutId of displacedPlanIds) {
            await resetPlanWithoutActivities(tx, plannedWorkoutId)
          }

          // 9. What describes the workout without the merged values goes with them: the next run
          //    would no longer see a difference
          const merged = { ...bestWorkout, ...updates }
          const isRecorded = hasNewStreams || hasNewExercises
          if (isRecorded || isPlanReplaced) await discardPlanAdherence(bestWorkout.id, tx)
          else await discardAdherenceIfRemeasured(measuredBefore, merged, tx)
          const isLoadReplaced = await discardResultsOfOldLoad(bestWorkout, correctedLoad, tx)
          isAnalysisOutdated =
            (await discardAnalysisOfMissingData(
              measuredBefore,
              merged,
              isRecorded || ownEntries.isAnalyzed,
              tx
            )) || isLoadReplaced
        }, MERGE_TRANSACTION_OPTIONS)
      )
    } catch (error) {
      if (isRecordNotFoundError(error)) {
        // A record named by this group was deleted between group computation and
        // now: the primary workout, one of the duplicates, or the planned workout
        // being linked (`Workout.plannedWorkout` is optional and nullable, so its
        // target can disappear on its own). The transaction rolled back in full,
        // so there is nothing half-merged to repair: skip the group and let the
        // caller carry on with the rest of the batch. Retrying here would fail
        // identically — the group itself is stale — so recovery is left to the
        // next run, which recomputes groups from live rows.
        logger.warn(
          'Skipping duplicate group: a record it names was deleted while the merge was running',
          {
            bestWorkoutId: group.bestWorkoutId,
            duplicateIds: group.toDelete,
            plannedWorkoutId: plannedWorkoutToUpdateId
          }
        )
        return { deletedCount: 0, keptCount: 0, skipped: true }
      }

      throw error
    }

    if (isOutrun && !isStale && attempt < MAX_MERGE_ATTEMPTS) {
      return this.mergeDuplicateGroup(group, attempt + 1)
    }
    if (isStale || isOutrun) return { deletedCount: 0, keptCount: 0, skipped: true }
    if (isAnalysisOutdated) await workoutRepository.announceUpdate(bestWorkout)

    // No single part completes a planned triathlon, but all of them, visible from now on, do.
    if (group.wholeCopyIds?.length && !isLinked && !autoLinkDisabledAt && !group.keepWinnerHidden) {
      await linkLegsToMultisportPlan({ ...bestWorkout, plannedWorkoutId: null })
    }

    const isRebuilt = await pbDetectionService.rebuildPBs(bestWorkout.userId, pbTypes)
    await pbDetectionService.rebuildUnsupported(
      bestWorkout.userId,
      recordHolderId,
      isRebuilt ? clearedMarker : undefined
    )
    await thresholdDetectionService.replaceHiddenRecommendations(bestWorkout.userId, recordHolderId)

    const loads = { ...bestWorkout, ...updates }
    if (duplicatesList.some(hasOtherTotals) && !loads.tss && !loads.trainingLoad) {
      // Without the load of the copy the day would count as a rest day
      try {
        await normalizeTSS(bestWorkout.id, bestWorkout.userId)
      } catch (error) {
        logger.warn('Could not work out the load of a merged workout', {
          workoutId: bestWorkout.id,
          error
        })
      }
    }

    // Update local bestWorkout object for consistency if needed by caller
    Object.assign(bestWorkout, updates)

    return {
      deletedCount: group.toDelete.length,
      keptCount: 1
    }
  }
}
