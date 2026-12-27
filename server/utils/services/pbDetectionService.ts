import { prisma as globalPrisma } from '../db'
import { findPeakEfforts } from '../interval-detection'
import { logger } from '@trigger.dev/sdk/v3'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { sportFamily } from '../../../shared/sport-family'
import {
  RUN_DISTANCE_TYPE,
  isMisfiledRecord,
  parseSportRecordType,
  sportRecordType,
  type RecordSport
} from '../../../shared/personal-best-types'
import { adaptiveSport } from '../../../shared/adaptive-sports'

export interface PersonalBestCandidate {
  type: string
  category: RecordSport | 'SWIM'
  value: number
  unit: string
  label: string
  metadata?: any
}

/**
 * Imports bring workouts in any order, so an old one can beat the stored record many times over
 * without being an achievement of today. A week covers devices that sync late.
 */
const NEW_WORKOUT_MS = 7 * 24 * 60 * 60 * 1000

// For Power and Elevation, HIGHER is better. For Pace/Time (unit: 's'), LOWER is better.
function isBetter(candidate: { value: number; unit: string }, value: number) {
  return candidate.unit === 's' ? candidate.value < value : candidate.value > value
}

export function sportCategory(workoutType?: string | null): RecordSport {
  const adaptive = adaptiveSport(workoutType)
  if (adaptive) return adaptive === 'wheelchair' ? 'WHEELCHAIR' : 'HANDCYCLE'
  if (/horse/i.test(workoutType || '')) return 'OTHER'
  const family = sportFamily(workoutType)
  if (family === 'Ride') return 'CYCLE'
  return family === 'Run' ? 'RUN' : 'OTHER'
}

/** Records to work out again after the transaction that removed or changed them. */
export interface RecordRebuild {
  types: string[]
  detectWorkoutId?: string
  clearedMarker?: ClearedBackfillMarker
}

/** Lets `restoreBackfillMarker` recognize that nothing cleared the marker again. Dates of a job are text. */
export interface ClearedBackfillMarker {
  backfilledAt: Date | string
  clearedAt: Date | string
}

const RUN_DISTANCES = [
  { dist: 400, label: '400m', type: 'RUN_400M' },
  { dist: 1000, label: '1km', type: 'RUN_1K' },
  { dist: 1609, label: '1mi', type: 'RUN_1MI' },
  { dist: 5000, label: '5km', type: 'RUN_5K' },
  { dist: 10000, label: '10km', type: 'RUN_10K' },
  { dist: 21097, label: 'Half Marathon', type: 'RUN_HM' },
  { dist: 42195, label: 'Marathon', type: 'RUN_MARATHON' }
]

function recordSport(type: string) {
  return parseSportRecordType(type)?.sport ?? (RUN_DISTANCE_TYPE.test(type) ? 'RUN' : null)
}

function changedSport(type: string, workoutType?: string | null) {
  const sport = recordSport(type)
  return Boolean(workoutType && sport && sportCategory(workoutType) !== sport)
}

type RecordWithWorkout = {
  type: string
  category: string
  workout?: { type: string | null } | null
}

/** Earlier versions kept some sports with others: all under cycling, or handcycling as cycling. */
export function isRecordOfOtherSport(record: RecordWithWorkout) {
  return isMisfiledRecord(record) || changedSport(record.type, record.workout?.type)
}

/** The sport of the workout counts, and the name of the record under it. Pace is for runs only. */
function ownRecordType({ type, category, workout }: RecordWithWorkout) {
  const sport = workout ? sportCategory(workout.type) : category
  const parsed = parseSportRecordType(type)
  return { sport, type: parsed && sportRecordType(parsed.baseType, sport) }
}

const isClimbRecord = (type: string) => parseSportRecordType(type)?.baseType === 'ELEVATION_GAIN'

/** GPS records a run of the full distance up to this much short. */
const DISTANCE_TOLERANCE = 0.002

/**
 * The shortest time over exactly `target` meters, with the start or the finish between two samples.
 * A recording that ends slightly short counts as the full distance at the pace it was run in.
 */
function fastestTimeOver(times: number[], distances: number[], target: number): number | null {
  const last = distances.length - 1
  const total = distances[last]! - distances[0]!
  if (!(total >= target * (1 - DISTANCE_TOLERANCE)) || total <= 0) return null
  if (total < target) {
    // Standing before the start and after the finish is not part of the run
    const start = distances.findLastIndex((meters) => meters === distances[0])
    const end = distances.indexOf(distances[last]!)
    return ((times[end]! - times[start]!) * target) / total
  }

  const timeBetween = (i: number, meters: number) =>
    times[i]! +
    ((meters - distances[i]!) / (distances[i + 1]! - distances[i]!)) * (times[i + 1]! - times[i]!)

  // The fastest stretch starts or finishes on a sample
  let best = Infinity
  for (let start = 0, end = 0; start <= last; start++) {
    const finish = distances[start]! + target
    while (end <= last && distances[end]! < finish) end++
    if (end > last) break
    best = Math.min(best, timeBetween(end - 1, finish) - times[start]!)
  }
  for (let end = 0, start = 0; end <= last; end++) {
    const from = distances[end]! - target
    if (from < distances[0]!) continue
    while (distances[start + 1]! <= from) start++
    best = Math.min(best, times[end]! - timeBetween(start, from))
  }
  return best
}

/** Faster than any sprinter (m/s): the position jumped. */
const MAX_RUN_SPEED = 12.5
/** Nobody starts this fast from standing (m/s): the device only updates the distance now and then. */
const MAX_START_SPEED = 7
/** The pace at which a late update was run, when nothing else tells (m/s). */
const LATE_UPDATE_SPEED = 2.5

/** Whether the distance soon goes back, so that a sudden gain was a wrong value and not a late one. */
function isTakenBack(times: number[], distances: number[], at: number, gain: number): boolean {
  const limit = Number(distances[at]) - gain / 2
  // As long as the gain would have taken to run
  const until = Number(times[at]) + gain / LATE_UPDATE_SPEED
  for (let i = at + 1; i < distances.length && !(Number(times[i]) > until); i++) {
    if (Number(distances[i] ?? NaN) < limit) return true
  }
  return false
}

/**
 * The samples with a time and a distance, which never goes back. Distance that arrived late is
 * spread over the time in which it stood still, and jumps of the position do not count.
 */
function cleanTrack(times: number[], distances: number[]): [number[], number[]] {
  const at: number[] = []
  const meters: number[] = []
  let reference = 0
  // Meters that jumps put the position off, and when they started: a smaller one within a larger one
  const jumps: { off: number; since: number }[] = []
  for (let i = 0; i < distances.length; i++) {
    const time = Number(times[i] ?? NaN)
    const distance = Number(distances[i] ?? NaN)
    if (!Number.isFinite(time) || !Number.isFinite(distance)) continue
    if (at.length === 0) {
      at.push(time)
      meters.push(0)
      reference = distance
      continue
    }
    if (time <= at.at(-1)!) continue

    const total = meters.at(-1)!
    const gain = Math.max(0, distance - reference)
    if (
      gain / (time - at.at(-1)!) > MAX_START_SPEED &&
      meters.at(-2) === total &&
      !isTakenBack(times, distances, i, gain)
    ) {
      while (meters.at(-2) === total && time - at.at(-1)! < gain / LATE_UPDATE_SPEED) {
        at.pop()
        meters.pop()
      }
    }
    const elapsed = time - at.at(-1)!
    const isJump = gain / elapsed > MAX_RUN_SPEED
    // After a wrong value the distance goes back to where it was. A smaller step back is noise.
    let drop = reference - distance
    let isRecovery = false
    if (isJump) {
      // The athlete ran on during the jump
      const off = gain - MAX_START_SPEED * elapsed
      while (jumps.length > 0 && jumps.at(-1)!.off <= off) jumps.pop()
      jumps.push({ off, since: at.at(-1)! })
    }
    while (jumps.length > 0 && drop >= jumps.at(-1)!.off / 2) {
      const { off, since } = jumps.pop()!
      isRecovery = true
      const left = off - drop
      if (left > MAX_RUN_SPEED * (time - since)) {
        jumps.push({ off: left, since })
        break
      }
      drop -= off
    }
    if (isRecovery || distance > reference) reference = distance
    at.push(time)
    meters.push(isJump ? total : total + gain)
  }
  return [at, meters]
}

function measureRun(type: string, streams: any): number | null {
  if (!Array.isArray(streams?.time) || !Array.isArray(streams?.distance)) return null
  const target = RUN_DISTANCES.find((run) => run.type === type)?.dist
  const time = target && fastestTimeOver(...cleanTrack(streams.time, streams.distance), target)
  return time ? Math.round(time) : null
}

/** Whether the missing 0.2% of an earlier measurement can explain why the record is better. */
function isCloseRun(type: string, recordValue: number, value: number): boolean {
  return RUN_DISTANCE_TYPE.test(type) && value - recordValue <= Math.max(2, value * 0.01)
}

/**
 * How records were measured before: up to 0.2% of the distance could be missing. Until they are
 * worked out again, a new run must not be compared with them as they are.
 */
function isEarlierMeasurement(record: { type: string; value: number }, streams: any): boolean {
  const target = RUN_DISTANCES.find(({ type }) => type === record.type)?.dist
  const times = streams?.time
  const distances = streams?.distance
  if (!target || !Array.isArray(times) || !Array.isArray(distances)) return false

  let minTime = Infinity
  let start = 0
  for (let end = 0; end < distances.length; end++) {
    while (distances[end]! - distances[start]! > target) {
      minTime = Math.min(minTime, times[end]! - times[start]!)
      start++
    }
    if (distances[end]! - distances[start]! >= target * (1 - DISTANCE_TOLERANCE)) {
      minTime = Math.min(minTime, times[end]! - times[start]!)
    }
  }
  return minTime === record.value
}

/** Whether a workout no longer has the effort that its record names. */
function isOutdatedRecord(
  record: { type: string; value: number },
  candidates: PersonalBestCandidate[],
  streams: any,
  workoutType?: string | null
): boolean {
  const candidate = candidates.find((c) => c.type === record.type)
  if (!candidate) return changedSport(record.type, workoutType) || canSupport(record.type, streams)
  return candidate.value !== record.value && !isBetter(candidate, record.value)
}

/**
 * A stored time from an earlier version as it would be measured today, so that a new run is
 * compared with the same distance, and the same run does not count as an improvement on itself.
 * Null when the stored value counts as it is.
 */
async function remeasureRecord(
  record: { value: number; workoutId: string | null } | null,
  candidate: PersonalBestCandidate,
  workoutId: string
): Promise<number | null> {
  const { type, value } = candidate
  if (!record?.workoutId || !RUN_DISTANCE_TYPE.test(type)) return null
  const isImprovement = isBetter(candidate, record.value)
  if (record.workoutId === workoutId && !isImprovement) return null
  // The earlier way could also count up to one sample too much, so an improvement is checked too
  if (!isImprovement && !isCloseRun(type, record.value, value)) return null

  const streams = await workoutStreamRepository.findByWorkoutId(record.workoutId)
  return isEarlierMeasurement({ type, value: record.value }, streams)
    ? measureRun(type, streams)
    : null
}

/** Whether the streams could hold an effort of this type, so that a missing one is really gone. */
function canSupport(type: string, streams: any) {
  if (!streams?.time?.length) return false
  if (parseSportRecordType(type)?.baseType.startsWith('POWER_')) return !!streams.watts?.length
  return RUN_DISTANCE_TYPE.test(type) && !!streams.distance?.length
}

/** Whether a workout that got a record from a merged copy has nothing to show for it. */
function isUnsupportedRecord(
  { type, value }: { type: string; value: number },
  candidates: PersonalBestCandidate[],
  streams: any,
  workout?: { type?: string | null; elevationGain?: number | null } | null
): boolean {
  const baseType = parseSportRecordType(type)?.baseType
  if (baseType === 'ELEVATION_GAIN') {
    return value > (workout?.elevationGain ?? 0) || changedSport(type, workout?.type)
  }
  const isStreamType = baseType?.startsWith('POWER_') || RUN_DISTANCE_TYPE.test(type)
  return (
    isStreamType &&
    (!canSupport(type, streams) ||
      isOutdatedRecord({ type, value }, candidates, streams, workout?.type))
  )
}

/**
 * Whether the time series of a workout are still the ones that were measured. The row lock makes a
 * new recording wait, whose own check then sees the record that is stored now.
 */
async function hasSameStreams(tx: any, workoutId: string, measuredAt: Date): Promise<boolean> {
  let [stored] = await tx.$queryRaw`
    SELECT "updatedAt" FROM "WorkoutStreamV2"
    WHERE "workoutId" = ${workoutId} AND cardinality("time") > 0 FOR SHARE`
  if (!stored) {
    ;[stored] = await tx.$queryRaw`
      SELECT "updatedAt" FROM "WorkoutStream" WHERE "workoutId" = ${workoutId} FOR SHARE`
  }
  return stored?.updatedAt.getTime() === measuredAt.getTime()
}

export const pbDetectionService = {
  /**
   * Analyze a workout's streams to detect new Personal Bests
   */
  async detectPBs(
    workoutOrId: string | any,
    prismaOverride?: any,
    isRetry = false
  ): Promise<any[] | null> {
    const prisma = prismaOverride || globalPrisma
    let workout: any

    if (typeof workoutOrId === 'string') {
      workout = await prisma.workout.findUnique({
        where: { id: workoutOrId },
        include: {
          user: true
        }
      })
      if (workout) {
        workout.streams = await workoutStreamRepository.findByWorkoutId(workoutOrId, {
          throwOnFailure: true
        })
      }
    } else {
      workout = workoutOrId
      // Ensure streams are loaded if passed as object
      if (!workout.streams && workout.id) {
        workout.streams = await workoutStreamRepository.findByWorkoutId(workout.id, {
          throwOnFailure: true
        })
      }
    }

    if (!workout || !workout.streams || (!workout.user && !workout.userId)) {
      return null
    }

    const userId = workout.userId || workout.user?.id
    // The visible copy counts, whoever asked for the check.
    if (!userId || workout.isDuplicate) return null

    const candidates = this.collectCandidates(workout)
    await this.separateSports(userId, candidates, prisma)

    // 4. PROCESS CANDIDATES
    const achievements: any[] = []
    let isRefused = false

    for (const candidate of candidates) {
      const isNewBest = await this.processCandidate(
        userId,
        workout.id,
        workout.date,
        candidate,
        prisma,
        true,
        () => (isRefused = true),
        workout.streams.updatedAt
      )
      if (isNewBest) {
        achievements.push(candidate)
      }
    }
    await this.rebuildOutdated(
      userId,
      workout.id,
      candidates,
      prisma,
      workout.streams,
      workout.type
    )
    if (isRefused && !isRetry) {
      achievements.push(...((await this.detectPBs(workout.id, prismaOverride, true)) ?? []))
    }

    return achievements
  },

  /**
   * Check a workout for records as soon as its streams are saved, AI analysis or not.
   * Imports run this for every workout, so only candidates that can change a record are
   * written. Never throws: ingestion must not fail over records.
   */
  async detectFromSavedStreams(workoutId: string, streams: any): Promise<void> {
    try {
      const workout = await globalPrisma.workout.findUnique({
        where: { id: workoutId },
        select: {
          userId: true,
          type: true,
          date: true,
          isDuplicate: true,
          elevationGain: true,
          averageHr: true,
          averageCadence: true,
          maxHr: true,
          maxCadence: true
        }
      })
      if (!workout || workout.isDuplicate) return

      // A corrected recording can come without the series that a record was measured on. The stored
      // streams decide, because a partial update leaves out series that stay.
      if (streams?.time?.length && !(streams.watts?.length && streams.distance?.length)) {
        await this.rebuildUnsupported(workout.userId, workoutId)
      }

      const candidates = this.collectCandidates({ ...workout, streams })
      if (candidates.length === 0) {
        await this.rebuildOutdated(
          workout.userId,
          workoutId,
          candidates,
          undefined,
          streams,
          workout.type
        )
        return
      }
      await this.separateSports(workout.userId, candidates)

      const records = await globalPrisma.personalBest.findMany({
        where: { userId: workout.userId, type: { in: candidates.map((c) => c.type) } },
        select: { type: true, value: true, date: true, workoutId: true }
      })

      // Until the athlete's history was looked through, a stored record can be missing or too low.
      const user = await globalPrisma.user.findUnique({
        where: { id: workout.userId },
        select: { personalBestsBackfilledAt: true }
      })
      const isHistoryKnown = Boolean(user?.personalBestsBackfilledAt)

      let isRefused = false
      for (const candidate of candidates) {
        const record = records.find((r) => r.type === candidate.type)
        const cannotChange =
          record &&
          record.workoutId !== workoutId &&
          !isBetter(candidate, record.value) &&
          !isCloseRun(candidate.type, record.value, candidate.value) &&
          !(candidate.value === record.value && workout.date < record.date)
        if (cannotChange) continue
        await this.processCandidate(
          workout.userId,
          workoutId,
          workout.date,
          candidate,
          undefined,
          isHistoryKnown,
          () => (isRefused = true),
          streams.updatedAt
        )
      }
      if (isRefused) await this.detectPBs(workoutId, undefined, true)
      await this.rebuildOutdated(
        workout.userId,
        workoutId,
        candidates,
        undefined,
        streams,
        workout.type
      )
    } catch (error) {
      console.error('[PBDetection] Failed to check a saved workout for personal bests', {
        workoutId,
        error
      })
    }
  },

  /**
   * Best efforts a single workout (with streams loaded) has to offer
   */
  collectCandidates(workout: any): PersonalBestCandidate[] {
    const candidates: PersonalBestCandidate[] = []
    const category = sportCategory(workout.type)

    const commonMetadata = {
      avgHr: workout.averageHr,
      avgCadence: workout.averageCadence,
      maxHr: workout.maxHr,
      maxCadence: workout.maxCadence
    }

    // 1. POWER PEAKS (Cycling or Running with Power)
    if (
      workout.streams.watts &&
      Array.isArray(workout.streams.watts) &&
      Array.isArray(workout.streams.time)
    ) {
      const powerPeaks = findPeakEfforts(
        workout.streams.time as number[],
        workout.streams.watts as number[],
        'power'
      )

      for (const peak of powerPeaks) {
        // No power at all is no effort, as in the power curve
        if (!(peak.value > 0)) continue
        candidates.push({
          type: sportRecordType(`POWER_${peak.duration_label.toUpperCase()}`, category),
          category,
          value: peak.value,
          unit: 'W',
          label: `Peak ${peak.duration_label} ${category === 'RUN' ? 'Running ' : ''}Power`,
          metadata: commonMetadata
        })
      }
    }

    // 2. RUNNING PACE PEAKS (Distance-based)
    if (
      category === 'RUN' &&
      workout.streams.distance &&
      Array.isArray(workout.streams.distance) &&
      Array.isArray(workout.streams.time)
    ) {
      const pacePBs = this.findFastestDistanceSegments(
        workout.streams.time as number[],
        workout.streams.distance as number[]
      )
      pacePBs.forEach((p) => (p.metadata = commonMetadata))
      candidates.push(...pacePBs)
    }

    // 3. ELEVATION PEAKS
    if (workout.elevationGain && workout.elevationGain > 0) {
      candidates.push({
        type: sportRecordType('ELEVATION_GAIN', category),
        category,
        value: workout.elevationGain,
        unit: 'm',
        label: 'Max Elevation Gain',
        metadata: commonMetadata
      })
    }

    return candidates
  },

  /**
   * Make room for the candidates in accounts whose records are older than the types per sport.
   * A record of another sport moves to the type of its sport, and the best effort of the right
   * sport takes its place. Earlier efforts that lost against another sport are looked up once.
   */
  async separateSports(
    userId: string,
    candidates: PersonalBestCandidate[],
    prismaOverride?: any
  ): Promise<void> {
    const prisma = prismaOverride || globalPrisma
    const types = candidates.map((candidate) => candidate.type)
    const baseTypes = types.flatMap((type) => parseSportRecordType(type)?.baseType ?? [])
    if (types.length === 0) return

    const records: RecordWithWorkout[] = await prisma.personalBest.findMany({
      where: { userId, type: { in: [...new Set([...baseTypes, ...types])] } },
      select: { type: true, category: true, workout: { select: { type: true } } }
    })
    const misfiled = records.filter(isRecordOfOtherSport)
    if (misfiled.length > 0) {
      await this.moveMisfiledRecords(
        userId,
        misfiled.map((record) => record.type),
        prisma
      )
    }

    const stored = new Set([
      ...records.map((record) => record.type),
      ...misfiled.map((record) => ownRecordType(record).type)
    ])
    const unseen = types.filter((type) => {
      const parsed = parseSportRecordType(type)
      return parsed && parsed.sport !== 'CYCLE' && !stored.has(type) && stored.has(parsed.baseType)
    })
    if (unseen.length === 0) return
    // Without this date, the next athlete profile read goes through all workouts anyway.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { personalBestsBackfilledAt: true }
    })
    if (user?.personalBestsBackfilledAt) await this.rebuildPBs(userId, unseen)
  },

  /**
   * Move records of other sports from the given types to the types of their sport, then work the
   * given types out from all workouts. Returns false when that has to be repeated.
   */
  async moveMisfiledRecords(
    userId: string,
    types: string[],
    prismaOverride?: any
  ): Promise<boolean> {
    const prisma = prismaOverride || globalPrisma
    const { vacated, clearedMarker } = await prisma.$transaction(async (tx: any) => {
      await lockUser(tx, userId)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-bests:${userId}`}))`
      const records = await tx.personalBest.findMany({
        where: { userId, type: { in: types } },
        select: {
          id: true,
          type: true,
          category: true,
          value: true,
          unit: true,
          workout: { select: { type: true } }
        }
      })
      const vacated: string[] = []
      for (const record of records.filter(isRecordOfOtherSport)) {
        const { sport: category, type } = ownRecordType(record)
        if (!type) {
          vacated.push(record.type)
          await tx.personalBest.delete({ where: { id: record.id } })
          continue
        }
        if (type !== record.type) {
          vacated.push(record.type)
          const current = await tx.personalBest.findUnique({
            where: { userId_type: { userId, type } }
          })
          if (current && !isBetter(record, current.value)) {
            await tx.personalBest.delete({ where: { id: record.id } })
            continue
          }
          if (current) await tx.personalBest.delete({ where: { id: current.id } })
        }
        await tx.personalBest.update({ where: { id: record.id }, data: { type, category } })
      }
      // If the process stops before the types are worked out, the next profile read does it.
      const clearedMarker =
        vacated.length > 0 ? await this.clearBackfillMarker(userId, tx) : undefined
      return { vacated, clearedMarker }
    }, USER_LOCK_TRANSACTION)
    return await this.rebuildRemoved(userId, vacated, clearedMarker)
  },

  /**
   * Remove the records set by a workout that is about to be deleted. Run it in the
   * same transaction as the delete (the foreign key nulls the link afterwards),
   * then pass the result to rebuildPBs.
   */
  async removeForWorkout(
    userId: string,
    workoutId: string,
    prisma: any,
    isAffected?: (type: string) => boolean
  ): Promise<string[]> {
    // The workout before its records, as in processCandidate: the other order can deadlock with it, or
    // miss a record that it stores meanwhile.
    await prisma.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${workoutId} FOR UPDATE`
    const where = { userId, workoutId }
    const stored: { type: string; category: string }[] = await prisma.personalBest.findMany({
      where,
      select: { type: true, category: true }
    })
    const records = isAffected ? stored.filter(({ type }) => isAffected(type)) : stored
    if (records.length === 0) return []
    await prisma.personalBest.deleteMany({
      where: isAffected ? { ...where, type: { in: records.map(({ type }) => type) } } : where
    })
    return records.flatMap((record: { type: string; category: string }) =>
      isMisfiledRecord(record)
        ? [record.type, sportRecordType(record.type, record.category)]
        : [record.type]
    )
  },

  /**
   * Bring the records of a workout in line with an edit of its sport, date or climbing, in the
   * transaction that saves the edit. What needs other workouts is returned for a rebuild.
   */
  async updateForEdit(
    before: { type: string | null; date: Date; elevationGain: number | null },
    workout: {
      id: string
      userId: string
      type: string | null
      date: Date
      elevationGain: number | null
      isDuplicate: boolean
    },
    tx: any
  ): Promise<RecordRebuild | undefined> {
    if (workout.isDuplicate) return undefined
    const { id, userId, date } = workout
    const sport = sportCategory(workout.type)
    const isOtherSport = sport !== sportCategory(before.type)
    const isOtherClimb = (workout.elevationGain ?? 0) !== (before.elevationGain ?? 0)
    let types: string[] = []
    let isDue = isOtherSport || isOtherClimb
    if (isDue) {
      types = await this.removeForWorkout(userId, id, tx, isOtherSport ? undefined : isClimbRecord)
    }

    if (date.getTime() !== before.date.getTime()) {
      const where = { userId, workoutId: id }
      await tx.personalBest.updateMany({ where, data: { date } })
      // Of equal efforts the earliest holds the record, so passing another workout can change it.
      const isLater = date > before.date
      const passed: { type: string | null }[] = await tx.workout.findMany({
        where: {
          userId,
          id: { not: id },
          isDuplicate: false,
          date: isLater ? { gte: before.date, lt: date } : { gt: date, lte: before.date }
        },
        select: { type: true },
        distinct: ['type']
      })
      if (passed.some(({ type }) => sportCategory(type) === sport)) {
        const held: { type: string }[] = await tx.personalBest.findMany({
          where,
          select: { type: true }
        })
        if (isLater) types.push(...held.map(({ type }) => type))
        isDue ||= !isLater || held.length > 0
      }
    }
    if (!isDue) return undefined
    return {
      types,
      detectWorkoutId: id,
      clearedMarker: await this.clearBackfillMarker(userId, tx)
    }
  },

  /**
   * Clears the backfill marker in the transaction that removes records, so that the next profile
   * read works them out again if the process stops before the rebuild. Pass the result to
   * `restoreBackfillMarker` after the rebuild; it is undefined when a backfill is due anyway.
   * `earlier` is a clearing whose rebuild this one belongs to: the result then stands for both.
   */
  async clearBackfillMarker(
    userId: string,
    tx: any,
    earlier?: ClearedBackfillMarker
  ): Promise<ClearedBackfillMarker | undefined> {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { personalBestsBackfilledAt: true, updatedAt: true }
    })
    // Also when it is empty already: the new `updatedAt` keeps an earlier removal from restoring it.
    const { updatedAt } = await tx.user.update({
      where: { id: userId },
      data: { personalBestsBackfilledAt: null },
      select: { updatedAt: true }
    })
    const isUnchanged =
      earlier && user?.updatedAt?.getTime() === new Date(earlier.clearedAt).getTime()
    const backfilledAt =
      user?.personalBestsBackfilledAt ?? (isUnchanged ? earlier.backfilledAt : undefined)
    return backfilledAt ? { backfilledAt, clearedAt: updatedAt } : undefined
  },

  /**
   * Any change of the user since then leaves the marker empty, because it could be another removal
   * whose rebuild is still due. The next profile read then only repeats the work.
   */
  async restoreBackfillMarker(userId: string, cleared: ClearedBackfillMarker): Promise<void> {
    await globalPrisma.user.updateMany({
      where: {
        id: userId,
        personalBestsBackfilledAt: null,
        updatedAt: new Date(cleared.clearedAt)
      },
      data: { personalBestsBackfilledAt: new Date(cleared.backfilledAt) }
    })
  },

  /** Work removed records out again, then put the marker back that was cleared with them. */
  async rebuildRemoved(
    userId: string,
    types: string[],
    clearedMarker?: ClearedBackfillMarker
  ): Promise<boolean> {
    const isRebuilt = await this.rebuildPBs(userId, types)
    if (isRebuilt && clearedMarker) await this.restoreBackfillMarker(userId, clearedMarker)
    return isRebuilt
  },

  /**
   * After a transaction that deleted a workout: works its records out again and checks the copy
   * that is shown in its place. Never throws: the deletion already happened.
   */
  async rebuildAfterDeletion(
    userId: string,
    types: string[],
    promotedId?: string,
    clearedMarker?: ClearedBackfillMarker
  ): Promise<void> {
    const isRebuilt = await this.rebuildPBs(userId, types)
    try {
      if (promotedId) await this.detectPBs(promotedId)
      if (isRebuilt && clearedMarker) await this.restoreBackfillMarker(userId, clearedMarker)
    } catch (error) {
      console.error('[PBDetection] Failed to check personal bests after a deletion:', error)
    }
  },

  /** Remove records of a workout, with the mark that a rebuild is due. */
  async removeTypes(
    userId: string,
    workoutId: string,
    types: string[],
    prisma: any,
    earlier?: ClearedBackfillMarker
  ): Promise<ClearedBackfillMarker | undefined> {
    return await prisma.$transaction(async (tx: any) => {
      await lockUser(tx, userId)
      await tx.personalBest.deleteMany({ where: { userId, workoutId, type: { in: types } } })
      return await this.clearBackfillMarker(userId, tx, earlier)
    }, USER_LOCK_TRANSACTION)
  },

  /**
   * Work out again the records that name this workout with a better value than it has now,
   * because its streams were corrected or the value came from a merged copy, or an effort its
   * streams no longer cover. Another workout may hold the record then.
   */
  async rebuildOutdated(
    userId: string,
    workoutId: string,
    candidates: PersonalBestCandidate[],
    prismaOverride?: any,
    streams?: any,
    workoutType?: string | null
  ): Promise<void> {
    const prisma = prismaOverride || globalPrisma
    const records = await prisma.personalBest.findMany({
      where: { userId, workoutId },
      select: { type: true, value: true }
    })
    const outdated = records
      .filter((record: { type: string; value: number }) =>
        isOutdatedRecord(record, candidates, streams, workoutType)
      )
      .map((record: { type: string }) => record.type)
    if (outdated.length === 0) return

    const clearedMarker = await this.removeTypes(userId, workoutId, outdated, prisma)
    await this.rebuildRemoved(userId, outdated, clearedMarker)
  },

  /**
   * Remove the records that a merge moved to a workout that has nothing to show for them: no
   * power or distance stream, a lower effort, or less climbing. The copy that held the effort no
   * longer counts. Returns what to work out again. `earlier` is from the transaction that moved the
   * records: the marker is put back here when all of them stay, and after a failure it stays
   * cleared. Never throws: the merge already happened.
   */
  async removeUnsupported(
    userId: string,
    workoutId: string,
    earlier?: ClearedBackfillMarker
  ): Promise<RecordRebuild> {
    try {
      const records = await globalPrisma.personalBest.findMany({
        where: { userId, workoutId },
        select: { type: true, value: true }
      })
      if (records.length === 0) {
        if (earlier) await this.restoreBackfillMarker(userId, earlier)
        return { types: [] }
      }

      const streams = await workoutStreamRepository.findByWorkoutId(workoutId, {
        throwOnFailure: true
      })
      const workout = await globalPrisma.workout.findUnique({
        where: { id: workoutId },
        select: { type: true, elevationGain: true }
      })
      const candidates = streams ? this.collectCandidates({ ...workout, streams }) : []
      const types = records
        .filter((record) => isUnsupportedRecord(record, candidates, streams, workout))
        .map((record) => record.type)
      if (types.length === 0) {
        if (earlier) await this.restoreBackfillMarker(userId, earlier)
        return { types }
      }
      return {
        types,
        clearedMarker: await this.removeTypes(userId, workoutId, types, globalPrisma, earlier)
      }
    } catch (error) {
      console.error('[PBDetection] Failed to check the records of a merged workout', {
        workoutId,
        error
      })
      return { types: [] }
    }
  },

  /** Work those records out again. This reads all workouts, so requests leave it to the worker. */
  async rebuildUnsupported(
    userId: string,
    workoutId: string,
    earlier?: ClearedBackfillMarker
  ): Promise<void> {
    const { types, clearedMarker } = await this.removeUnsupported(userId, workoutId, earlier)
    if (types.length > 0) await this.rebuildRemoved(userId, types, clearedMarker)
  },

  /**
   * Work the records of a workout out again after a copy was separated from it. The caller cleared
   * the backfill marker with that change. Returns whether it worked, and the marker to put back.
   */
  async reconcileWorkout(
    userId: string,
    workoutId: string,
    earlier?: ClearedBackfillMarker
  ): Promise<{ isRebuilt: boolean; clearedMarker?: ClearedBackfillMarker }> {
    try {
      const { types, clearedMarker } = await globalPrisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        const types = await this.removeForWorkout(userId, workoutId, tx)
        if (types.length === 0) return { types, clearedMarker: earlier }
        // A job that stops after this runs again and finds no records to work out. It must not put
        // the marker back then.
        return { types, clearedMarker: await this.clearBackfillMarker(userId, tx, earlier) }
      }, USER_LOCK_TRANSACTION)
      const isRebuilt = await this.rebuildPBs(userId, types)
      await this.detectPBs(workoutId)
      return { isRebuilt, clearedMarker }
    } catch (error) {
      console.error('[PBDetection] Failed to work the records of a workout out again', {
        workoutId,
        error
      })
      return { isRebuilt: false }
    }
  },

  /**
   * Recompute the given record types from the remaining workouts. A type that no
   * workout supports stays cleared. Never throws: the deletion already happened. Returns
   * whether it worked.
   */
  async rebuildPBs(userId: string, types: string[]): Promise<boolean> {
    if (types.length === 0) return true
    try {
      const needed = new Map<string, Set<'time' | 'watts' | 'distance'>>()
      for (const type of types) {
        const sport = recordSport(type)
        if (!sport) continue
        const record = parseSportRecordType(type)
        const pace = !record
        const fields = needed.get(sport) ?? new Set<'time' | 'watts' | 'distance'>()
        if (pace || record?.baseType.startsWith('POWER_')) {
          fields.add('time')
          fields.add(pace ? 'distance' : 'watts')
        }
        needed.set(sport, fields)
      }
      if (!needed.size) return true
      const workouts = await globalPrisma.workout.findMany({
        where: { userId, isDuplicate: false },
        orderBy: { date: 'asc' },
        select: {
          id: true,
          type: true,
          date: true,
          elevationGain: true,
          averageHr: true,
          averageCadence: true,
          maxHr: true,
          maxCadence: true
        }
      })

      const best = new Map<
        string,
        { candidate: PersonalBestCandidate; workoutId: string; date: Date; measuredAt?: Date }
      >()
      for (const [sport, fields] of needed) {
        const eligible = workouts.filter((w) => sportCategory(w.type) === sport)
        for (let i = 0; i < eligible.length; i += 100) {
          const batch = eligible.slice(i, i + 100)
          const ids = batch.map((w) => w.id)
          const streams = fields.size
            ? await workoutStreamRepository.findSeriesByWorkoutIds(ids, [...fields], {
                numericJson: true,
                throwOnFailure: true
              })
            : await workoutStreamRepository.findManyByWorkoutIds(ids, {
                fields: [],
                throwOnFailure: true
              })
          let lastYieldAt = Date.now()
          for (let idx = 0; idx < batch.length; idx++) {
            const workout = batch[idx]!
            const workoutStreams = streams.get(workout.id)
            if (!workoutStreams) continue
            for (const candidate of this.collectCandidates({
              ...workout,
              streams: workoutStreams
            })) {
              if (!types.includes(candidate.type)) continue
              const current = best.get(candidate.type)?.candidate
              if (!current || isBetter(candidate, current.value)) {
                best.set(candidate.type, {
                  candidate,
                  workoutId: workout.id,
                  date: workout.date,
                  measuredAt: workoutStreams.updatedAt
                })
              }
            }
            // Yield periodically so long PB rebuilds across hundreds of workouts do not block
            // heartbeats, health checks, or Redis I/O on the shared worker event loop.
            if (idx + 1 < batch.length && ((idx + 1) % 5 === 0 || Date.now() - lastYieldAt >= 20)) {
              await new Promise<void>((resolve) => setImmediate(resolve))
              lastYieldAt = Date.now()
            }
          }
        }
      }
      const refused: string[] = []
      for (const { candidate, workoutId, date, measuredAt } of best.values()) {
        // Restoring an older effort is not a new achievement: no history entry.
        await this.processCandidate(
          userId,
          workoutId,
          date,
          candidate,
          undefined,
          false,
          () => refused.push(candidate.type),
          measuredAt
        )
      }
      if (refused.length > 0) {
        throw new Error(`Workouts changed during the rebuild of ${refused.join(', ')}`)
      }
      return true
    } catch (error) {
      console.error('[PBDetection] Failed to rebuild personal bests:', error)
      // Let the next athlete profile read backfill them instead.
      await globalPrisma.user
        .update({ where: { id: userId }, data: { personalBestsBackfilledAt: null } })
        .catch(() => {})
      return false
    }
  },

  /**
   * Backfill all personal bests for a user in memory across 100-workout batches and
   * persist only the final winning record per type.
   */
  async backfillUserPBs(userId: string, prismaOverride?: any): Promise<number> {
    const prisma = prismaOverride || globalPrisma
    let existingRecords: Array<{
      type: string
      category: string
      value: number
      workoutId: string | null
      workout?: { type: string | null } | null
    }> = await prisma.personalBest.findMany({
      where: { userId },
      select: {
        type: true,
        category: true,
        value: true,
        workoutId: true,
        workout: { select: { type: true } }
      }
    })

    const misfiled = existingRecords.filter(isRecordOfOtherSport).map((record) => record.type)
    if (misfiled.length > 0) {
      await this.moveMisfiledRecords(userId, misfiled, prisma)
      existingRecords = await prisma.personalBest.findMany({
        where: { userId },
        select: { type: true, category: true, value: true, workoutId: true }
      })
    }

    // A removal of records from here on needs another run: it changes the date of the user.
    const started = await prisma.user.findUnique({
      where: { id: userId },
      select: { updatedAt: true }
    })
    if (!started) return 0

    const workouts = await prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        OR: [
          { streams: { isNot: null } },
          { streamsV2: { isNot: null } },
          // A merge that stopped before its check can have left records without their recording
          { personalBests: { some: {} }, duplicates: { some: {} } }
        ]
      },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        userId: true,
        type: true,
        date: true,
        elevationGain: true,
        averageHr: true,
        averageCadence: true,
        maxHr: true,
        maxCadence: true,
        duplicates: { select: { id: true }, take: 1 }
      }
    })
    if (workouts.length === 0) return 0

    const existingByWorkout = new Map<
      string,
      Array<{ type: string; category: string; value: number; workoutId: string | null }>
    >()
    for (const record of existingRecords) {
      if (!record.workoutId) continue
      const list = existingByWorkout.get(record.workoutId)
      if (list) list.push(record)
      else existingByWorkout.set(record.workoutId, [record])
    }

    const best = new Map<
      string,
      { candidate: PersonalBestCandidate; workoutId: string; date: Date; measuredAt?: Date }
    >()
    const outdatedByWorkout = new Map<string, Array<{ type: string; value: number }>>()

    for (let i = 0; i < workouts.length; i += 100) {
      const batch = workouts.slice(i, i + 100)
      const streams = await workoutStreamRepository.findSeriesByWorkoutIds(
        batch.map((workout: { id: string }) => workout.id),
        ['time', 'watts', 'distance'],
        { throwOnFailure: true }
      )
      let lastYieldAt = Date.now()
      for (let idx = 0; idx < batch.length; idx++) {
        const workout = batch[idx]!
        const workoutStreams = streams.get(workout.id)
        const existingForWorkout = existingByWorkout.get(workout.id) ?? []
        const isMerged = workout.duplicates?.length > 0
        if (!workoutStreams && !(isMerged && existingForWorkout.length > 0)) continue

        const candidates = workoutStreams
          ? this.collectCandidates({ ...workout, streams: workoutStreams })
          : []
        for (const candidate of candidates) {
          const current = best.get(candidate.type)
          if (
            !current ||
            isBetter(candidate, current.candidate.value) ||
            (candidate.value === current.candidate.value && workout.date < current.date)
          ) {
            best.set(candidate.type, {
              candidate,
              workoutId: workout.id,
              date: workout.date,
              measuredAt: workoutStreams!.updatedAt
            })
          }
        }

        if (existingForWorkout.length > 0) {
          const outdated = existingForWorkout.filter((record) =>
            isMerged
              ? isUnsupportedRecord(record, candidates, workoutStreams, workout)
              : isOutdatedRecord(record, candidates, workoutStreams, workout.type)
          )
          if (outdated.length > 0) outdatedByWorkout.set(workout.id, outdated)
        }

        if (idx + 1 < batch.length && ((idx + 1) % 5 === 0 || Date.now() - lastYieldAt >= 20)) {
          await new Promise<void>((resolve) => setImmediate(resolve))
          lastYieldAt = Date.now()
        }
      }
    }

    for (const [workoutId, records] of outdatedByWorkout.entries()) {
      for (const { type, value } of records) {
        // Another value was measured on a recording that was saved meanwhile.
        await prisma.personalBest.deleteMany({
          where: { userId, workoutId, type: { in: [type] }, value }
        })
      }
    }

    const restoredTypes = new Set(
      [...outdatedByWorkout.values()].flat().map((record) => record.type)
    )
    const refused: string[] = []
    for (const { candidate, workoutId, date, measuredAt } of best.values()) {
      await this.processCandidate(
        userId,
        workoutId,
        date,
        candidate,
        prisma,
        !restoredTypes.has(candidate.type),
        () => refused.push(candidate.type),
        measuredAt
      )
    }
    // The second best workout may hold those now. A failure leaves the backfill due.
    if (!(await this.rebuildPBs(userId, refused))) return workouts.length

    const completedAt = new Date()
    await prisma.user.updateMany({
      where: { id: userId, updatedAt: started.updatedAt },
      data: { personalBestsBackfilledAt: completedAt, runningRecordsV1At: completedAt }
    })

    return workouts.length
  },

  /** The meters that a recording really covered, without jumps of the position. */
  recordedDistance(times: number[], distances: number[]): number {
    return cleanTrack(times, distances)[1].at(-1) ?? 0
  },

  /**
   * Find fastest time for standard distances (m)
   */
  findFastestDistanceSegments(times: number[], distances: number[]): PersonalBestCandidate[] {
    const [at, meters] = cleanTrack(times, distances)
    if (at.length === 0) return []
    return RUN_DISTANCES.flatMap(({ dist, label, type }) => {
      const time = Math.round(fastestTimeOver(at, meters, dist) ?? 0)
      if (!(time > 0)) return []
      // We store time (s) for pace PBs
      return { type, category: 'RUN' as const, value: time, unit: 's', label: `Fastest ${label}` }
    })
  },

  /**
   * Check if a candidate beats the current record and save it. `onRefused` is called when the
   * workout was deleted, hidden or edited since it was read and no longer has this effort, or its
   * streams were saved again after `measuredAt`, the `updatedAt` of the measured ones.
   */
  async processCandidate(
    userId: string,
    workoutId: string,
    date: Date,
    candidate: PersonalBestCandidate,
    prismaOverride?: any,
    recordHistory = true,
    onRefused?: () => void,
    measuredAt?: Date
  ): Promise<boolean> {
    const prisma = prismaOverride || globalPrisma
    const read = (db: any) =>
      db.personalBest.findUnique({ where: { userId_type: { userId, type: candidate.type } } })
    const stored = await read(prisma)
    const remeasured = await remeasureRecord(stored, candidate, workoutId)
    const compare = (record: any) => {
      const isSameRecord =
        record?.workoutId === stored?.workoutId && record?.value === stored?.value
      const existing =
        remeasured !== null && isSameRecord ? { ...record, value: remeasured } : record
      return { existing, ...this.compareWithRecord(candidate, workoutId, date, existing) }
    }

    // Most candidates change nothing, so only the others wait for the lock. An old record that
    // measures differently today is written even then.
    const isCorrection = remeasured !== null && remeasured !== stored?.value
    if (!compare(stored).changesRecord && !isCorrection) return false

    return await prisma.$transaction(async (tx: any) => {
      // Imports run side by side: without the lock, a slower one could replace a better record.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-bests:${userId}`}))`
      // It can have been hidden behind another copy or deleted since it was read. The row lock makes
      // a merge wait, which then moves this record to the visible copy.
      const [workout] = await tx.$queryRaw`
        SELECT "isDuplicate", "type", "date", "elevationGain" FROM "Workout"
        WHERE "id" = ${workoutId} FOR SHARE`
      const isClimb = isClimbRecord(candidate.type)
      if (
        !workout ||
        workout.isDuplicate ||
        changedSport(candidate.type, workout.type) ||
        (isClimb && workout.elevationGain < candidate.value) ||
        (!isClimb && measuredAt && !(await hasSameStreams(tx, workoutId, measuredAt)))
      ) {
        onRefused?.()
        return false
      }
      date = workout.date ?? date

      const record = await read(tx)
      const { existing, isValueImprovement, changesRecord } = compare(record)
      if (!changesRecord) {
        // No achievement: only the value of the old effort is put right.
        if (existing && existing.value !== record.value) {
          await tx.personalBest.update({
            where: { userId_type: { userId, type: candidate.type } },
            data: { value: existing.value }
          })
        }
        return false
      }

      await tx.personalBest.upsert({
        where: {
          userId_type: {
            userId,
            type: candidate.type
          }
        },
        update: {
          value: candidate.value,
          workoutId,
          date,
          category: candidate.category,
          unit: candidate.unit,
          metadata: candidate.metadata
        },
        create: {
          userId,
          type: candidate.type,
          category: candidate.category,
          value: candidate.value,
          unit: candidate.unit,
          workoutId,
          date,
          metadata: candidate.metadata
        }
      })

      // Log achievement to MetricHistory. Checking the same workout again is not one, nor is an
      // old workout.
      if (!isValueImprovement || existing?.workoutId === workoutId) return false
      if (!recordHistory || Date.now() - date.getTime() > NEW_WORKOUT_MS) return false
      await tx.metricHistory.create({
        data: {
          userId,
          type: `PB_${candidate.type}`,
          value: candidate.value,
          oldValue: existing?.value || null,
          workoutId,
          source: 'AUTOMATIC',
          date,
          notes: `New Personal Best: ${candidate.label}`
        }
      })

      return true
    })
  },

  compareWithRecord(
    candidate: PersonalBestCandidate,
    workoutId: string,
    date: Date,
    existing: any
  ): { isValueImprovement: boolean; changesRecord: boolean } {
    const isValueImprovement = !existing || isBetter(candidate, existing.value)

    // The same effort in an older workout: the record dates from then, imports run in any order
    const isEarlierTie = !!existing && candidate.value === existing.value && date < existing.date

    // The same effort of the same workout: only its details are filled in
    const isSameWorkoutBackfill =
      !!existing &&
      existing.workoutId === workoutId &&
      candidate.value === existing.value &&
      Boolean(candidate.metadata)

    return {
      isValueImprovement,
      changesRecord: isValueImprovement || isEarlierTie || isSameWorkoutBackfill
    }
  }
}
