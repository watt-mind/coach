import { isDeepStrictEqual } from 'node:util'
import { UnrecoverableError } from 'bullmq'
import type { Integration, Prisma, Workout } from '@prisma/client'
import { prisma } from '../db'
import { HIDDEN_RACE } from '../hidden-race'
import { HIDDEN_WORKOUT } from '../hidden-workout'
import { withoutDeletedSportProfiles } from '../deleted-sport-profiles'
import {
  fetchIntervalsAthleteProfile,
  fetchIntervalsWorkouts,
  fetchIntervalsActivity,
  fetchIntervalsWellness,
  fetchIntervalsEvent,
  fetchIntervalsPlannedWorkouts,
  buildIntervalsWorkoutUpdate,
  normalizeIntervalsWorkout,
  normalizeIntervalsWellness,
  normalizeIntervalsPlannedWorkout,
  normalizeIntervalsSportType,
  normalizeIntervalsCalendarNote,
  fetchIntervalsActivityStreams,
  fetchIntervalsAthlete,
  hasInvalidIntervalsElevationMetadata,
  computeElevationGainFromAltitudeStream
} from '../intervals'
import { needsAthleteTimezone, parseIntervalsActivityDate } from '../intervals-dates'
import {
  hasRefusedLoad,
  MAX_FITNESS,
  readIntervalsFitness,
  readIntervalsLoad
} from '../intervals-loads'
import { workoutRepository } from '../repositories/workoutRepository'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { PROVIDER_RAW_KEYS } from '../wellness-edits'
import { eventRepository, isUnpublishedEvent } from '../repositories/eventRepository'
import { keepGoalDeadlines } from '../goal-deadlines'
import { processQueuedRemovals } from '../planned-workout-service'
import { clearNewRaceDays } from '../race-day-sessions'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { calendarNoteRepository } from '../repositories/calendarNoteRepository'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { athleteMetricsService } from '../athleteMetricsService'
import { isDerivedTSS, normalizeTSS, recalculateDerivedTSS } from '../normalize-tss'
import {
  calculateWorkoutStress,
  recalculateStressAfterDate,
  recalculateStressAfterMove,
  scheduleStressRecalculation
} from '../calculate-workout-stress'
import { publishActivityEvent } from '../activity-realtime'
import { getUserTimezone, getEndOfDayUTC, getUserLocalDate, toStoredDay } from '../date'
import { yieldTaskHeartbeat } from '../task-runtime'
import {
  calculateLapSplits,
  calculatePaceVariability,
  calculateAveragePace,
  analyzePacingStrategy,
  detectSurges
} from '../pacing'
import { calculateZoneSeconds, DEFAULT_HR_ZONES, DEFAULT_POWER_ZONES } from '../training-metrics'
import { hasReadings } from '../../../shared/zone-times'
import { triggerReadinessCheckIfNeeded } from './wellness-analysis'
import { promoteBestDuplicate } from '../duplicate-promotion'
import {
  linkWorkoutToPairedPlannedWorkout,
  resetPlanWithoutActivities
} from '../planned-workout-linking'
import { pbDetectionService, type ClearedBackfillMarker } from './pbDetectionService'
import { triggerWorkoutDeduplicationIfEnabled } from '../trigger-workout-deduplication'
import { shouldIngestWellness } from '../integration-settings'
import { refreshFuelingAfterCalendarImport } from '../nutrition/calendar-import-fueling'
import { refreshFuelingAfterImport } from '../nutrition/refresh-stored-fueling'
import { persistIntervalsPlannedWorkoutImport } from '../canonical-planned-workout-write'
import { requeuePendingPublication } from '../planned-workout-manual-structure-edit'
import { NO_INTEGRATION_ERROR, queueSyncOperation } from '../intervals-sync'
import { enqueueIntervalsStreamSync } from '../intervals-stream-queue'
import { roundToTwoDecimals } from '../number'
import { summarizePowerFromWatts } from '../power-metrics'
import { bodyMeasurementService } from './bodyMeasurementService'
import { NOT_COMPLETED } from '../plan-logic'
import {
  discardAdherenceIfRemeasured,
  isMeasuredDifferently,
  MEASURED_SELECT,
  type MeasuredWorkout
} from '../outdated-adherence'
import { isEstimatedTSS } from '../workout-edits'
import { mergeWorkoutTags } from '../workout-tags'
import { isPossibleClimb } from '../../../shared/workout-limits'
import { WorkoutConverter } from '../workout-converter'
import { formatStrengthWorkoutText } from '../strength-exercise-library'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../shared/structured-workout-contract'
import {
  hasPowerZonesOfItsSport,
  normalizeWorkoutSport
} from '../../../shared/workout-support-matrix'
import { withIndoorFtp } from '../../../shared/indoor-ftp'

const THRESHOLDS_OF_ZONES = {
  powerZones: ['ftp'],
  hrZones: ['lthr', 'maxHr'],
  paceZones: ['thresholdPace']
}

/**
 * Fills what the profile of one sport lacks. An import is no profile sync, which the athlete may have
 * turned off: nothing that is stored is replaced, and no other sport or general value is written.
 */
async function addMissingSportSettings(userId: string, workoutType: string) {
  const integration = await prisma.integration.findUnique({
    where: { userId_provider: { userId, provider: 'intervals' } }
  })
  if (!integration) return

  const profile = await fetchIntervalsAthleteProfile(integration)
  const offered = withoutDeletedSportProfiles<any>(
    profile.sportSettings ?? [],
    integration.settings
  )
  // Intervals.icu can have several profiles of one sport, for example one for indoor rides
  const sport = normalizeWorkoutSport(workoutType)
  const incoming =
    offered.find((setting) => setting.types?.includes(workoutType)) ??
    offered.find((setting) =>
      setting.types?.some((type: string) => normalizeWorkoutSport(type) === sport)
    )
  if (!incoming) return

  const stored = await sportSettingsRepository.getByUserId(userId)
  const existing: any = stored.find(
    (setting: any) => setting.source === 'intervals' && setting.externalId === incoming.externalId
  )
  if (!existing) {
    await sportSettingsRepository.upsertSettings(userId, [incoming])
    return
  }

  const missing: Record<string, unknown> = {}
  for (const key of ['ftp', 'indoorFtp', 'lthr', 'maxHr', 'thresholdPace']) {
    if (!existing[key] && incoming[key]) missing[key] = incoming[key]
  }
  for (const [zones, thresholds] of Object.entries(THRESHOLDS_OF_ZONES)) {
    // The provider's zones belong to its thresholds, not to other ones of the athlete
    const fits = thresholds.every((key) => !existing[key] || existing[key] === incoming[key])
    // Zones that the athlete emptied stay so
    const isCleared = Boolean(existing.zoneConfiguration?.clearedZones?.[zones])
    if (!existing[zones]?.length && !isCleared && incoming[zones]?.length && fits) {
      missing[zones] = incoming[zones]
    }
  }
  if (Object.keys(missing).length === 0) return

  await sportSettingsRepository.upsertSettings(userId, [{ id: existing.id, ...missing }])
}

async function getPlanningSettings(userId: string, type?: string | null) {
  return withIndoorFtp(await sportSettingsRepository.getForActivityType(userId, type || ''), type)
}

type SportProfile = Awaited<ReturnType<typeof sportSettingsRepository.getForActivityType>>

async function settingsForIntervalsImport(
  userId: string,
  workoutType: string,
  profiles: Map<string, SportProfile>,
  refreshedTypes: Set<string>
) {
  if (profiles.has(workoutType)) return profiles.get(workoutType)
  const sport = normalizeWorkoutSport(workoutType)
  const profile = await getPlanningSettings(userId, workoutType)
  const hasPaceZones = Array.isArray(profile?.paceZones) && profile.paceZones.length > 0
  const hasPowerZones = Array.isArray(profile?.powerZones) && profile.powerZones.length > 0
  const needsPaceProfile = (sport === 'run' || sport === 'swim') && !hasPaceZones
  const needsPowerProfile = sport === 'ride' && !hasPowerZones
  if (refreshedTypes.has(workoutType) || (!needsPaceProfile && !needsPowerProfile)) {
    profiles.set(workoutType, profile)
    return profile
  }

  // Another type can use the same profile, which a refresh may change before it fails.
  profiles.clear()
  refreshedTypes.add(workoutType)

  try {
    await addMissingSportSettings(userId, workoutType)
  } catch (error) {
    console.warn('[Intervals Import] Failed to refresh sport settings before import', {
      userId,
      workoutType,
      error: error instanceof Error ? error.message : String(error)
    })
  }
  const refreshed = (await getPlanningSettings(userId, workoutType)) || profile
  profiles.set(workoutType, refreshed)
  return refreshed
}

function hasDateForActivityUpsert(activity: any): boolean {
  return !!parseIntervalsActivityDate(activity)
}

/** The athlete's time zone as an argument, only when the activity's time cannot be placed without it. */
async function timezoneForActivity(userId: string, activity: any): Promise<[timezone?: string]> {
  return needsAthleteTimezone(activity) ? [await getUserTimezone(userId)] : []
}

async function upsertIntervalsActivity(userId: string, activity: any) {
  const timezone = await timezoneForActivity(userId, activity)
  const normalized = normalizeIntervalsWorkout(activity, userId, ...timezone)
  const { externalId } = normalized
  return await workoutRepository.upsert(
    userId,
    'intervals',
    externalId,
    normalized,
    // A tag that the athlete adds while the import waits for the lock is kept
    (stored) => buildIntervalsWorkoutUpdate(activity, userId, stored, ...timezone)
  )
}

/** What an import has to know of the stored workout to keep the athlete's own changes. */
const IMPORTED_PLAN_SELECT = {
  id: true,
  externalId: true,
  date: true,
  startTime: true,
  title: true,
  description: true,
  type: true,
  durationSec: true,
  distanceMeters: true,
  tss: true,
  workIntensity: true,
  structuredWorkout: true,
  modifiedLocally: true,
  lastStructureEditedAt: true,
  lastStructureEditSource: true,
  lastStructurePublishedAt: true,
  lastRemoteStructureSeenAt: true,
  structureHash: true,
  remoteStructureHash: true,
  syncConflict: true,
  syncStatus: true,
  lastSyncedAt: true,
  completed: true,
  rawJson: true,
  updatedAt: true
} satisfies Prisma.PlannedWorkoutSelect

/**
 * Intervals.icu only has the exercises of a gym session as text, without its blocks and videos, or
 * not at all. As long as that text says the same, the import gets the stored session.
 */
function keepLocalExercises(existingRecord: any, normalizedPlanned: any, sportSettings: any) {
  const stored = existingRecord?.structuredWorkout
  if (!stored?.exercises?.length) return
  const { type } = existingRecord
  const isOtherSport =
    type &&
    normalizedPlanned.type &&
    normalizeIntervalsSportType(type) !== normalizeIntervalsSportType(normalizedPlanned.type)
  if (isOtherSport) return
  const incoming = normalizedPlanned.structuredWorkout
  if (incoming?.exercises?.length) {
    const published = WorkoutConverter.parseIntervalsGymDescription(
      formatStrengthWorkoutText(stored)
    )
    if (!isDeepStrictEqual(published, incoming.exercises)) return
  } else if (incoming?.steps?.length) {
    incoming.exercises = stored.exercises
    if (stored.blocks) incoming.blocks = stored.blocks
    if (stored.coachInstructions) incoming.coachInstructions ??= stored.coachInstructions
    return
  }

  // Canonical like every other import, so that the next one recognizes it as the same.
  normalizedPlanned.structuredWorkout = {
    ...adaptStructuredWorkout(stored, {
      source: 'INTERVALS_IMPORT',
      zoneProfileSnapshot: createZoneProfileSnapshot(sportSettings || {})
    }),
    ...(stored.coachInstructions ? { coachInstructions: stored.coachInstructions } : {})
  }
}

/** Saves an event. Edits that were waiting for publication are published with its new steps. */
async function importPlannedWorkout(
  options: Parameters<typeof persistIntervalsPlannedWorkoutImport>[1]
) {
  const mergedId = await persistIntervalsPlannedWorkoutImport(prisma, options)
  if (!mergedId) return
  const merged = await prisma.plannedWorkout.findUnique({
    where: { id: mergedId },
    select: { externalId: true, structureRevision: true }
  })
  if (merged) await requeuePendingPublication(options.userId, mergedId, merged)
}

/** The weekly targets and notes that Intervals.icu keeps under this name are not for the athlete. */
function isInternalWeeklyNote(event: any) {
  return (
    event.name === 'Weekly' &&
    (event.category === 'TARGET' || (event.category === 'NOTE' && Boolean(event.for_week)))
  )
}

/** Events of workouts and races deleted here that Intervals.icu still has. An import must not restore them. */
async function findUnconfirmedRemovals(userId: string): Promise<Set<string>> {
  const removals = await prisma.syncQueue.findMany({
    where: {
      userId,
      OR: [
        {
          entityType: { in: ['planned_workout', 'racing_event'] },
          operation: 'DELETE',
          status: { in: ['PENDING', 'PROCESSING', 'FAILED'] }
        },
        HIDDEN_RACE,
        HIDDEN_WORKOUT
      ]
    },
    select: { payload: true }
  })
  return new Set(removals.map(({ payload }) => String((payload as any)?.externalId)))
}

/** The events of races that were edited here and that Intervals.icu does not have like that yet. */
async function findUnpublishedRaces(userId: string, externalIds: string[]): Promise<Set<string>> {
  const races = await prisma.event.findMany({
    where: { userId, source: 'intervals', externalId: { in: externalIds } },
    select: { externalId: true, syncStatus: true, source: true }
  })
  return new Set(races.filter(isUnpublishedEvent).map((race) => race.externalId!))
}

/**
 * Tries again to publish edited races that nothing in the queue waits for, for example after the
 * athlete was disconnected. Until they are published, imports leave them alone. A failed one gets
 * its next attempts a day later.
 */
async function requeueUnpublishedRaces(userId: string) {
  try {
    const races = await prisma.event.findMany({
      where: {
        userId,
        source: 'intervals',
        syncStatus: { in: ['PENDING', 'FAILED', 'LOCAL_ONLY'] }
      },
      select: { id: true, externalId: true }
    })
    if (races.length === 0) return

    const tried = await prisma.syncQueue.findMany({
      where: {
        userId,
        entityType: 'racing_event',
        entityId: { in: races.map((race) => race.id) },
        operation: { not: 'DELETE' },
        OR: [
          { status: { in: ['PENDING', 'PROCESSING'] } },
          {
            status: 'FAILED',
            error: { not: NO_INTEGRATION_ERROR },
            updatedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
          }
        ]
      },
      select: { entityId: true }
    })
    const triedIds = new Set(tried.map((item) => item.entityId))
    for (const { id, externalId } of races) {
      if (triedIds.has(id)) continue
      await queueSyncOperation({
        userId,
        entityType: 'racing_event',
        entityId: id,
        operation: 'UPDATE',
        payload: { id, externalId }
      })
    }
  } catch (error) {
    console.error('[Intervals Sync] Failed to queue unpublished races again:', error)
  }
}

/**
 * Sends the removals of what was deleted while the athlete was disconnected. What is on the calendar
 * again, because an older version imported it once more, stays.
 */
async function requeueOfflineRemovals(userId: string, connectedAccount: string | null) {
  const failed = await prisma.syncQueue.findMany({
    where: {
      userId,
      entityType: { in: ['planned_workout', 'racing_event'] },
      operation: 'DELETE',
      status: 'FAILED',
      error: NO_INTEGRATION_ERROR
    },
    select: { id: true, entityType: true, payload: true }
  })
  // Intervals.icu numbers accounts with and without an "i". Of older removals the account is unknown.
  const plainId = (account: unknown) => String(account).replace(/^i/, '')
  const isOfOtherAccount = ({ payload }: { payload: unknown }) => {
    const { athleteId } = (payload ?? {}) as { athleteId?: string }
    // Zero stands for the owner of the API key.
    const connected = plainId(connectedAccount ?? 0)
    return Boolean(athleteId) && connected !== '0' && plainId(athleteId) !== connected
  }
  const removals = failed.filter((removal) => !isOfOtherAccount(removal))
  if (removals.length === 0) return

  const eventIdOf = ({ payload }: { payload: unknown }) => String((payload as any)?.externalId)
  const externalId = { in: removals.map(eventIdOf) }
  const [workouts, openWorkouts, races] = await Promise.all([
    prisma.plannedWorkout.findMany({ where: { userId, externalId }, select: { externalId: true } }),
    // The completed workout of a deleted race stays, so it says nothing about the race.
    prisma.plannedWorkout.findMany({
      where: { userId, externalId, ...NOT_COMPLETED },
      select: { externalId: true }
    }),
    prisma.event.findMany({
      where: { userId, source: 'intervals', externalId },
      select: { externalId: true }
    })
  ])
  const workoutIds = new Set(workouts.map((workout) => workout.externalId))
  const raceIds = new Set([...openWorkouts, ...races].map((item) => item.externalId))
  const isBack = (removal: (typeof removals)[number]) =>
    (removal.entityType === 'racing_event' ? raceIds : workoutIds).has(eventIdOf(removal))

  const outdated = removals.filter(isBack).map(({ id }) => id)
  const waiting = removals.filter((removal) => !isBack(removal)).map(({ id }) => id)
  if (outdated.length > 0) {
    await prisma.syncQueue.updateMany({
      where: { id: { in: outdated }, status: 'FAILED' },
      data: { status: 'SUPERSEDED', completedAt: new Date(), error: null }
    })
  }
  if (waiting.length > 0) {
    await prisma.syncQueue.updateMany({
      where: { id: { in: waiting }, status: 'FAILED' },
      data: { status: 'PENDING', attempts: 0 }
    })
  }
}

/** The versions of the imported races, to find the ones that change while an import runs. */
async function readRaceVersions(userId: string, externalIds?: string[]) {
  const races = await prisma.event.findMany({
    where: {
      userId,
      source: 'intervals',
      externalId: externalIds ? { in: externalIds } : { not: null }
    },
    select: { externalId: true, updatedAt: true }
  })
  return new Map(races.map((race) => [race.externalId!, race.updatedAt.getTime()]))
}

/** Whether a race was saved or deleted here since `versions` were read. */
async function hasRaceChanged(
  userId: string,
  externalId: string,
  versions: Map<string, number>,
  tx: Prisma.TransactionClient = prisma
) {
  const race = await tx.event.findUnique({
    where: { userId_source_externalId: { userId, source: 'intervals', externalId } },
    select: { updatedAt: true }
  })
  return race?.updatedAt.getTime() !== versions.get(externalId)
}

/** Whether a workout on the calendar has an edit that Intervals.icu does not have yet. */
function isUnpublishedWorkout(
  workout: { modifiedLocally?: boolean | null; syncStatus?: string | null } | null | undefined
) {
  return Boolean(workout?.modifiedLocally && workout.syncStatus && workout.syncStatus !== 'SYNCED')
}

const MAX_FAILED_RACE_CHECKS = 3
const RACING_CATEGORIES = ['EVENT', 'RACE_A', 'RACE_B', 'RACE_C']

/**
 * Splits races that are missing from a date window: the ones that are gone from Intervals.icu, and
 * the events of those that only moved to a day outside of it. A race is in neither list when the
 * answer is unclear, so it stays as it is.
 */
async function checkMissingRaces(integration: Integration, externalIds: string[]) {
  const gone: string[] = []
  const moved: any[] = []
  let failures = 0
  for (const externalId of externalIds) {
    await yieldTaskHeartbeat()
    try {
      const event = await fetchIntervalsEvent(integration, externalId)
      if (event) moved.push(event)
      else gone.push(externalId)
    } catch (error) {
      console.warn(`[Intervals Sync] Kept race ${externalId}, it could not be checked:`, error)
      // Each failure can take minutes of retries; the next import checks the others.
      if (++failures >= MAX_FAILED_RACE_CHECKS) break
    }
  }
  return { gone, moved }
}

async function fetchDetailedIntervalsActivityIfNeeded(
  userId: string,
  activityId: string,
  fallbackActivity: any
) {
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'intervals'
      }
    }
  })

  if (!integration) return { activity: fallbackActivity }

  try {
    const detailedActivity = await fetchIntervalsActivity(integration, activityId)

    if (hasDateForActivityUpsert(detailedActivity)) {
      console.info(
        `[IntervalsService] Recovered sparse activity webhook payload via detailed fetch for activity ${activityId}`
      )
      return { activity: detailedActivity }
    }

    console.warn(
      `[IntervalsService] Detailed fetch still missing usable activity date for activity ${activityId}`
    )
    return { activity: fallbackActivity }
  } catch (error) {
    console.warn(
      `[IntervalsService] Failed to fetch detailed activity ${activityId} for webhook fallback`,
      error
    )
    const status = (error as { status?: number })?.status
    if (status === 404 || status === 410) return { activity: fallbackActivity, gone: true }
    return { activity: fallbackActivity, failure: error }
  }
}

function toRoundedOrNull(value: any): number | null {
  return typeof value === 'number' ? Math.round(value) : null
}

function toNumberOrNull(value: any): number | null {
  return typeof value === 'number' ? value : null
}

function normalizeIntensityValue(activity: any): number | null {
  let val = activity?.icu_intensity ?? activity?.intensity
  if (typeof val !== 'number') return null
  if (val > 5) val = val / 100
  return Math.round(val * 10000) / 10000
}

function calculateChunkCount(startDate: Date, endDate: Date, chunkDays: number): number {
  const msPerDay = 24 * 60 * 60 * 1000
  const diffDays = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / msPerDay) + 1)
  return Math.max(1, Math.ceil(diffDays / chunkDays))
}

function parseIntervalsWellnessDate(recordId: unknown): Date | null {
  if (typeof recordId !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(recordId)) return null
  const rawDate = new Date(recordId)
  if (Number.isNaN(rawDate.getTime())) return null

  return new Date(Date.UTC(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), rawDate.getUTCDate()))
}

async function buildIntervalsWellnessContext(userId: string, records: any[]) {
  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'intervals'
      }
    },
    select: { settings: true }
  })

  const intervalsSettings = (integration?.settings as Record<string, any> | null) || {}
  const readinessScale: string | undefined = intervalsSettings.readinessScale || undefined
  const sleepScoreScale = intervalsSettings.sleepScoreScale || 'STANDARD'
  const timezone = await getUserTimezone(userId)
  const localToday = getUserLocalDate(timezone)

  const days = records.flatMap((record) => parseIntervalsWellnessDate(record?.id) ?? [])
  const readinessHistory =
    days.length > 0 && needsReadinessHistory(readinessScale, records)
      ? await loadReadinessHistory(
          userId,
          new Date(Math.min(...days.map(Number))),
          new Date(Math.max(...days.map(Number)))
        )
      : undefined

  return {
    readinessScale,
    sleepScoreScale,
    readinessHistory,
    localToday
  }
}

/** The raw readiness of each day with a wellness record, by the time of the day. */
type ReadinessHistory = Map<number, unknown>

const READINESS_HISTORY_DAYS = 60

/** The stored readiness of the days from `start` to `end` and of the recorded days before them. */
async function loadReadinessHistory(
  userId: string,
  start: Date,
  end: Date
): Promise<ReadinessHistory> {
  const select = { date: true, rawJson: true }
  const [earlier, current] = await Promise.all([
    wellnessRepository.getForUser(userId, {
      where: { date: { lt: start } },
      limit: READINESS_HISTORY_DAYS,
      orderBy: { date: 'desc' },
      select
    }),
    wellnessRepository.getForUser(userId, { startDate: start, endDate: end, select })
  ])
  return new Map(
    [...earlier, ...current].map(({ date, rawJson }) => [
      date.getTime(),
      (rawJson as any)?.readiness
    ])
  )
}

/**
 * The raw readiness of the last recorded days before a day. Later days are left out, so that a day
 * reads the same whether it arrives alone, with others, or once more.
 */
function readinessBefore(history: ReadinessHistory, day: Date): number[] {
  return [...history.keys()]
    .filter((time) => time < day.getTime())
    .sort((a, b) => a - b)
    .slice(-READINESS_HISTORY_DAYS)
    .map((time) => history.get(time))
    .filter((value) => typeof value === 'number')
}

/** Whether earlier raw values are needed to read a readiness. */
function needsReadinessHistory(scale: string | undefined, records: any[]) {
  if (scale && scale !== 'STANDARD' && scale !== 'HRV4TRAINING') return false
  return records.some(
    (record) =>
      typeof record?.readiness === 'number' &&
      (scale === 'HRV4TRAINING' || (record.readiness > 0 && record.readiness <= 10))
  )
}

/**
 * Whether a wellness record only differs from the imported one in calories and macros, which are
 * not imported. Coach Watts may have sent them itself (see intervalsNutritionExport.ts).
 */
async function isNutritionOnlyWellnessChange(userId: string, record: any) {
  const date = parseIntervalsWellnessDate(record?.id)
  if (!date) return false
  const ignored = [
    'updated',
    'kcalConsumed',
    'carbohydrates',
    'protein',
    'fatTotal',
    ...PROVIDER_RAW_KEYS
  ]
  const relevant = (source: Record<string, any>) =>
    Object.fromEntries(
      Object.entries(source).filter(([key, value]) => value != null && !ignored.includes(key))
    )
  for (let attempt = 1; attempt <= 5; attempt++) {
    const existing = await wellnessRepository.getByDate(userId, date)
    const imported = existing?.rawJson as Record<string, any> | null | undefined
    if (!existing || !imported) return false
    if (!isDeepStrictEqual(relevant(imported), relevant(record))) return false
    if (!record.updated) return true
    if (await wellnessRepository.advanceRevision(existing, record.updated)) return true
  }
  return false
}

type RefusedDays = { refusedDays?: Date[] }

/** Remembers a day whose fitness was impossible and therefore not imported. */
function noteRefusedFitness(record: any, context: RefusedDays) {
  const date = parseIntervalsWellnessDate(record?.id)
  const isRefused = [record?.ctl, record?.atl].some(
    (value) => value != null && readIntervalsFitness(value) === null
  )
  if (date && isRefused) (context.refusedDays ??= []).push(date)
}

/**
 * An import leaves a stored value alone when it has none, so impossible ones from an earlier sync
 * have to go separately. The workouts from there on come first: if that fails, the next sync still
 * finds the days.
 */
async function clearImpossibleFitness(userId: string, days: Date[] = []) {
  if (days.length === 0) return
  const isImpossible = (field: 'ctl' | 'atl') => [
    { [field]: { lt: 0 } },
    { [field]: { gt: MAX_FITNESS } }
  ]
  const first = await prisma.wellness.findFirst({
    where: { userId, date: { in: days }, OR: [...isImpossible('ctl'), ...isImpossible('atl')] },
    orderBy: { date: 'asc' },
    select: { date: true }
  })
  if (!first) return

  await recalculateStressAfterDate(userId, first.date)
  for (const field of ['ctl', 'atl'] as const) {
    await prisma.wellness.updateMany({
      where: { userId, date: { in: days }, OR: isImpossible(field) },
      data: { [field]: null }
    })
  }
}

async function upsertIntervalsWellnessSnapshot(
  userId: string,
  wellness: any,
  context: {
    /** Undefined until the athlete chose one */
    readinessScale: string | undefined
    sleepScoreScale: string
    /** Undefined when no value needs it */
    readinessHistory: ReadinessHistory | undefined
    /** The athlete's today as UTC midnight, like the wellness dates it is compared with. */
    localToday: Date
    /** The newest recent weight of the records so far, for `applyLatestWeight`. */
    latestWeight?: { value: number; date: Date }
  } & RefusedDays
) {
  const wellnessDate = parseIntervalsWellnessDate(wellness?.id)
  if (!wellnessDate || wellnessDate > context.localToday) return false

  const normalizedWellness = normalizeIntervalsWellness(
    wellness,
    userId,
    wellnessDate,
    context.readinessScale,
    context.sleepScoreScale,
    {
      historicalRawReadiness:
        context.readinessHistory && readinessBefore(context.readinessHistory, wellnessDate)
    }
  )

  if (normalizedWellness.weight) {
    normalizedWellness.weight = roundToTwoDecimals(normalizedWellness.weight)
  }

  const { record, isChanged, stale } = await wellnessRepository.upsert(
    userId,
    wellnessDate,
    normalizedWellness,
    normalizedWellness,
    'intervals',
    {
      readinessScale: context.readinessScale,
      clearFields: ['stress', 'fatigue', 'soreness', 'mood', 'motivation', 'injury', 'comments'],
      replaceRawJson: true
    }
  )
  if (stale) return false
  context.readinessHistory?.set(wellnessDate.getTime(), wellness.readiness)

  await bodyMeasurementService.recordWellnessMetrics(
    userId,
    {
      id: record.id,
      date: record.date,
      weight: normalizedWellness.weight,
      bodyFat: normalizedWellness.bodyFat,
      rawJson: normalizedWellness.rawJson,
      stored: record
    },
    'intervals'
  )

  const isRecent = new Date().getTime() - wellnessDate.getTime() < 7 * 24 * 60 * 60 * 1000
  if (
    isRecent &&
    normalizedWellness.weight &&
    (!context.latestWeight || wellnessDate >= context.latestWeight.date)
  ) {
    context.latestWeight = { value: normalizedWellness.weight, date: wellnessDate }
  }

  return isChanged
}

/**
 * Once per sync rather than per day: each weight change rebuilds the stored fueling plans.
 */
async function applyLatestWeight(userId: string, latest?: { value: number; date: Date }) {
  if (!latest) return
  await athleteMetricsService.updateMetrics(
    userId,
    { weight: latest.value, date: latest.date },
    { weightUpdateSource: 'sync' }
  )
}

async function upsertIntervalsFitnessSnapshot(
  userId: string,
  record: any,
  context: {
    /** The athlete's today as UTC midnight, like the wellness dates it is compared with. */
    localToday: Date
  }
) {
  const wellnessDate = parseIntervalsWellnessDate(record?.id)
  if (!wellnessDate || wellnessDate > context.localToday) return false

  const rawJsonPatch: Record<string, any> = {
    id: record.id
  }
  if (record.sportInfo !== undefined) rawJsonPatch.sportInfo = record.sportInfo
  if (record.atlLoad !== undefined) rawJsonPatch.atlLoad = record.atlLoad
  if (record.ctlLoad !== undefined) rawJsonPatch.ctlLoad = record.ctlLoad
  if (record.rampRate !== undefined) rawJsonPatch.rampRate = record.rampRate

  const patchData: Record<string, any> = {
    userId,
    date: wellnessDate,
    rawJson: rawJsonPatch
  }

  if (typeof record.ctl === 'number') patchData.ctl = readIntervalsFitness(record.ctl)
  if (typeof record.atl === 'number') patchData.atl = readIntervalsFitness(record.atl)

  const { isNew } = await wellnessRepository.upsert(
    userId,
    wellnessDate,
    patchData as any,
    patchData as any,
    'intervals'
  )

  return isNew
}

type IntervalsSyncOptions = {
  skipExisting?: boolean
}

function getIntervalsPlannedDescription(event: any): string {
  return typeof event?.description === 'string' ? event.description : ''
}

function hasHumangoSignature(event: any): boolean {
  const description = getIntervalsPlannedDescription(event)
  return /redirect\.humango\.ai|view on humango/i.test(description)
}

function getIntervalsPlannedStartTime(event: any): string | null {
  if (typeof event?.start_date_local !== 'string' || !event.start_date_local.includes('T'))
    return null
  const timePart = event.start_date_local.split('T')[1]
  if (!timePart || timePart.length < 5) return null
  return timePart.substring(0, 5)
}

function buildHumangoReconciliationLogPayload(params: {
  userId: string
  date: string
  type: string | null
  startTime: string | null
  incomingExternalId: string
  incomingUid?: string | null
  matchedPlannedWorkoutId?: string
  previousExternalId?: string
  previousUid?: string | null
  reason: string
}) {
  return {
    scope: 'intervals.calendar_updated',
    action: 'humango_planned_workout_reconciliation',
    ...params
  }
}

function getIntervalsDeletedEventIds(deletedEvents: any[]): string[] {
  return deletedEvents
    .map((entry: any) => {
      if (entry == null) return null
      if (typeof entry === 'string' || typeof entry === 'number') {
        return String(entry)
      }
      if (typeof entry === 'object' && 'id' in entry && entry.id != null) {
        return String(entry.id)
      }
      return null
    })
    .filter((id: string | null): id is string => !!id)
}

type WebhookRetry = { logId?: string; queuedAt?: number }

async function laterCalendarDeletions(retry: WebhookRetry, athleteId: string | number) {
  const original = retry.logId
    ? await prisma.webhookLog.findUnique({
        where: { id: retry.logId },
        select: { createdAt: true }
      })
    : null
  const since = original?.createdAt ?? (retry.queuedAt != null ? new Date(retry.queuedAt) : null)
  if (!since) return new Set<string>()
  const later = await prisma.webhookLog.findMany({
    where: {
      provider: 'intervals',
      eventType: 'CALENDAR_UPDATED',
      status: 'PROCESSED',
      createdAt: { gt: since },
      payload: { path: ['athlete_id'], equals: athleteId }
    },
    select: { payload: true }
  })
  return new Set(
    later.flatMap(({ payload }) => {
      const deleted = (payload as { deleted_events?: unknown } | null)?.deleted_events
      return Array.isArray(deleted) ? getIntervalsDeletedEventIds(deleted) : []
    })
  )
}

function isIncompleteStravaIntervalsActivity(activity: any): boolean {
  return (
    activity?.source === 'STRAVA' &&
    typeof activity?._note === 'string' &&
    activity._note.includes('not available via the API')
  )
}

const NOT_ACTIVITIES = ['Note', 'Holiday']

/** The rules of the batch import for one activity: no notes, and no empty copy of a Strava ride. */
async function isLeftOutOfImport(userId: string, activity: any): Promise<boolean> {
  if (NOT_ACTIVITIES.includes(activity?.type)) return true
  if (!isIncompleteStravaIntervalsActivity(activity)) return false

  const [strava, existing] = await Promise.all([
    prisma.integration.findUnique({
      where: { userId_provider: { userId, provider: 'strava' } },
      select: { id: true }
    }),
    prisma.workout.findFirst({
      where: { userId, externalId: String(activity.id) },
      select: { id: true }
    })
  ])
  return Boolean(strava || existing)
}

/**
 * Remove the racing event left behind when its Intervals item became a regular workout.
 *
 * Events without a priority are published to Intervals as WORKOUT, so for these WORKOUT does not
 * mean the race is gone.
 */
async function deleteFormerRacingEvent(userId: string, externalId: string) {
  await deleteImportedEvents(userId, { externalId, priority: { not: null } })
}

/**
 * Deletes planned workouts whose events are gone from Intervals.icu. A completed one stays with its
 * recording, and so does one with an edit that Intervals.icu does not have, or an open conflict.
 * These keep the id of the event: publishing them creates a new one when the old one is missing.
 */
async function deleteImportedPlannedWorkouts(userId: string, externalIds: string[]) {
  const where = {
    userId,
    externalId: { in: externalIds },
    syncConflict: false,
    modifiedLocally: false,
    AND: [NOT_COMPLETED, { OR: [{ syncStatus: 'SYNCED' }, { syncStatus: null }] }]
  } satisfies Prisma.PlannedWorkoutWhereInput
  await prisma.plannedWorkout.deleteMany({ where })
}

/**
 * Deletes events that are gone from Intervals.icu; goal deadlines taken from them follow. One with an
 * edit that Intervals.icu does not have stays.
 */
async function deleteImportedEvents(
  userId: string,
  which: Omit<Prisma.EventWhereInput, 'userId' | 'source' | 'OR'>
) {
  const where = {
    userId,
    source: 'intervals',
    ...which,
    OR: [{ syncStatus: 'SYNCED' }, { syncStatus: null }]
  } satisfies Prisma.EventWhereInput
  await prisma.$transaction(
    (tx) => keepGoalDeadlines(userId, where, () => tx.event.deleteMany({ where }), tx),
    USER_LOCK_TRANSACTION
  )
}

/**
 * Saves an imported race, and moves the goal deadlines taken from it, or neither. A race that
 * changed or was deleted here since `versions` were read stays as it is. The saved version takes its
 * place in `versions`, because one webhook can carry several versions of the same race.
 */
async function importRace(
  userId: string,
  externalId: string,
  data: ReturnType<typeof racingEventData>,
  versions: Map<string, number>
) {
  const seen = { updatedAt: versions.get(externalId) }
  let queuedRemovals = 0
  const saved = await prisma.$transaction(async (tx) => {
    // Deleting a race waits for this import, or has finished before the check.
    await lockUser(tx, userId)
    if (await hasRaceChanged(userId, externalId, versions, tx)) return null
    const where = { userId_source_externalId: { userId, source: 'intervals', externalId } }
    const before = await tx.event.findUnique({ where })
    // A triathlon is sent as 'Other', so that answer doesn't change the race here.
    const isSameSport = before?.type && normalizeIntervalsSportType(before.type) === data.type
    const imported = isSameSport ? { ...data, type: before.type } : data
    await keepGoalDeadlines(
      userId,
      { source: 'intervals', externalId },
      () => eventRepository.upsertExternal(userId, 'intervals', externalId, imported, tx, seen),
      tx
    )
    const race = await tx.event.findUnique({ where })
    // The days are refreshed with the rest of the import.
    if (race) ({ queuedRemovals } = await clearNewRaceDays(tx, userId, before, race))
    return race
  }, USER_LOCK_TRANSACTION)
  if (saved) versions.set(externalId, saved.updatedAt.getTime())
  await processQueuedRemovals(queuedRemovals)
}

/**
 * The local event of a race on Intervals.icu. What Intervals.icu does not send is left out,
 * so that an import keeps the athlete's own value. It has no virtual or public flag.
 */
function racingEventData(planned: any, normalized: any, category: string) {
  const timePart = planned.start_date_local?.split('T')[1]
  const priorities: Record<string, string> = { RACE_A: 'A', RACE_B: 'B', RACE_C: 'C' }

  return {
    title: normalized.title,
    description: planned.description || '',
    // A calendar day at midnight UTC, the time is in startTime
    date: normalized.date,
    startTime: timePart && timePart.length >= 5 ? timePart.substring(0, 5) : null,
    type: planned.type || 'Other',
    priority: priorities[category] ?? null,
    distance: normalized.distanceMeters ? normalized.distanceMeters / 1000 : undefined,
    expectedDuration: normalized.durationSec ? normalized.durationSec / 3600 : undefined,
    location: planned.location || undefined,
    syncStatus: 'SYNCED'
  }
}

/** Loads of a workout stored from a partial payload. Never fails the webhook. */
async function updateWorkoutLoad(
  userId: string,
  workoutId: string,
  move?: { from: Date; to?: Date },
  isLoadRefused = false
) {
  try {
    if (move?.to) await recalculateStressAfterMove(userId, move.from, move.to)
    const tssResult = await normalizeTSS(workoutId, userId)
    if (tssResult.tss !== null || isLoadRefused) {
      await calculateWorkoutStress(workoutId, userId)
    }
  } catch (error) {
    console.error(`[IntervalsService] Failed to update the load of workout ${workoutId}`, error)
  }
}

export const IntervalsService = {
  /**
   * Get athlete profile from Intervals.icu
   */
  async getAthlete(accessToken: string, athleteId: string) {
    return await fetchIntervalsAthlete(accessToken, athleteId)
  },

  /**
   * Get normalized athlete profile from Intervals.icu
   */
  async getAthleteProfile(integration: any) {
    return await fetchIntervalsAthleteProfile(integration)
  },

  /**
   * Sync athlete profile settings (Basic + Sports)
   */
  async syncProfile(userId: string) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      }
    })

    if (!integration) {
      throw new Error(`Intervals integration not found for user ${userId}`)
    }

    const profile = await fetchIntervalsAthleteProfile(integration)

    // Update Basic Settings via Service to sync goals/zones.
    // A value the provider does not have is left out: null would clear the athlete's own.
    await athleteMetricsService.updateMetrics(
      userId,
      {
        weight: profile.weight ?? undefined,
        maxHr: profile.maxHR ?? undefined,
        lthr: profile.lthr ?? undefined,
        ftp: profile.ftp ?? undefined,
        restingHr: profile.restingHR || undefined
      },
      { weightUpdateSource: 'sync' }
    )

    // Update Sport Settings using Repository
    if (profile.sportSettings && profile.sportSettings.length > 0) {
      const sportSettings = withoutDeletedSportProfiles(profile.sportSettings, integration.settings)
      await athleteMetricsService.withFuelingFollowingIndoorFtp(userId, () =>
        sportSettingsRepository.upsertSettings(userId, sportSettings)
      )
    }

    return profile
  },

  /**
   * Sync activities for a user within a given date range.
   * Chunks the range into 14-day batches to reduce long-running ingestion work.
   */
  async syncActivities(
    userId: string,
    startDate: Date,
    endDate: Date,
    options: IntervalsSyncOptions = {}
  ) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      }
    })

    if (!integration) {
      throw new Error(`Intervals integration not found for user ${userId}`)
    }

    if (!integration.ingestWorkouts) {
      console.log(
        `[Intervals Sync] ⏭️ Skipping activity sync for user ${userId} (ingestWorkouts disabled)`
      )
      return 0
    }

    // Calculate 'now' to cap historical data fetching
    const timezone = await getUserTimezone(userId)
    const now = new Date()
    const historicalEndLocal = getEndOfDayUTC(timezone, now)
    const historicalEnd = endDate > historicalEndLocal ? historicalEndLocal : endDate

    let totalUpsertedCount = 0
    let currentEnd = new Date(historicalEnd)
    const totalChunks = calculateChunkCount(startDate, historicalEnd, 14)
    let chunkIndex = 0

    // Process in 14-day chunks, going backwards from newest to oldest
    while (currentEnd >= startDate) {
      await yieldTaskHeartbeat()
      chunkIndex++

      const currentStart = new Date(currentEnd)
      currentStart.setDate(currentStart.getDate() - 14)
      const effectiveStart = currentStart < startDate ? startDate : currentStart

      console.log(
        `[Intervals Sync] Activity chunk ${chunkIndex}/${totalChunks}: ${effectiveStart.toISOString().split('T')[0]} to ${currentEnd.toISOString().split('T')[0]}`
      )

      const chunkUpserted = await IntervalsService._syncActivitiesBatch(
        userId,
        integration,
        effectiveStart,
        currentEnd,
        options
      )
      totalUpsertedCount += chunkUpserted
      console.log(
        `[Intervals Sync] Activity chunk ${chunkIndex}/${totalChunks} complete. New workouts: ${chunkUpserted}. Total new workouts: ${totalUpsertedCount}`
      )

      // Move to the day before currentStart
      currentEnd = new Date(effectiveStart)
      currentEnd.setDate(currentEnd.getDate() - 1)

      // Break if we processed the very first day
      if (effectiveStart <= startDate) break
    }

    await triggerWorkoutDeduplicationIfEnabled(userId)

    return totalUpsertedCount
  },

  /**
   * Internal helper to sync a batch of activities.
   */
  async _syncActivitiesBatch(
    userId: string,
    integration: any,
    startDate: Date,
    endDate: Date,
    options: IntervalsSyncOptions = {}
  ) {
    const allActivities = await fetchIntervalsWorkouts(integration, startDate, endDate)
    const incompleteStravaActivityIds = allActivities
      .filter((activity) => isIncompleteStravaIntervalsActivity(activity))
      .map((activity) => String(activity.id))

    const [activeStravaIntegration, existingMirroredStravaWorkouts] = await Promise.all([
      prisma.integration.findUnique({
        where: {
          userId_provider: {
            userId,
            provider: 'strava'
          }
        },
        select: { id: true }
      }),
      incompleteStravaActivityIds.length > 0
        ? prisma.workout.findMany({
            where: {
              userId,
              externalId: { in: incompleteStravaActivityIds }
            },
            select: { externalId: true }
          })
        : Promise.resolve([])
    ])
    const existingMirroredStravaWorkoutIds = new Set(
      existingMirroredStravaWorkouts.map((workout) => workout.externalId)
    )

    // Filter out Notes/Holidays. Keep mirrored Strava activities only when they are the
    // user's only remaining source for that workout after a reconnect/reset.
    const activities = allActivities.filter((activity) => {
      if (NOT_ACTIVITIES.includes(activity.type)) {
        return false
      }

      if (isIncompleteStravaIntervalsActivity(activity)) {
        const activityId = String(activity.id)
        if (activeStravaIntegration) {
          return false
        }

        if (existingMirroredStravaWorkoutIds.has(activityId)) {
          return false
        }
      }
      return true
    })

    let pendingActivities = activities

    if (options.skipExisting && activities.length > 0) {
      const existingWorkouts = await prisma.workout.findMany({
        where: {
          userId,
          source: 'intervals',
          externalId: { in: activities.map((activity) => String(activity.id)) }
        },
        select: { externalId: true }
      })

      const existingIds = new Set(existingWorkouts.map((workout) => workout.externalId))
      pendingActivities = activities.filter((activity) => !existingIds.has(String(activity.id)))

      console.log(
        `[Intervals Sync] Skip-existing filtered ${existingWorkouts.length} workouts in ${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`
      )
    }

    console.log(
      `[Intervals Sync] Retrieved ${allActivities.length} raw activities, ${pendingActivities.length} eligible after filtering for ${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`
    )

    let upsertedCount = 0
    let activityIndex = 0

    for (const summaryActivity of pendingActivities) {
      await yieldTaskHeartbeat()
      activityIndex++
      console.log(
        `[Intervals Sync] Processing activity ${activityIndex}/${pendingActivities.length}: ${summaryActivity.id}`
      )

      // Fetch detailed activity data to get icu_intervals and other granular fields
      let activity = summaryActivity
      try {
        activity = await fetchIntervalsActivity(integration, summaryActivity.id)
      } catch (error) {
        console.warn(
          `[IntervalsService] Failed to fetch detailed activity ${summaryActivity.id}, using summary data. Error: ${error}`
        )
      }

      // Link to Planned Workout if paired in Intervals.icu
      let pairedPlannedWorkoutId: string | null = null
      if (activity.paired_event_id) {
        const pairedExternalId = String(activity.paired_event_id)
        const plannedWorkout = await prisma.plannedWorkout.findUnique({
          where: {
            userId_externalId: {
              userId,
              externalId: pairedExternalId
            }
          },
          select: { id: true }
        })
        pairedPlannedWorkoutId = plannedWorkout?.id ?? null
      }

      const { isNew: workoutIsNew, record: upsertedWorkout } = await upsertIntervalsActivity(
        userId,
        activity
      )
      if (workoutIsNew) {
        upsertedCount++
      }

      if (pairedPlannedWorkoutId) {
        await linkWorkoutToPairedPlannedWorkout(userId, upsertedWorkout.id, pairedPlannedWorkoutId)
      }

      // Normalize TSS
      try {
        const tssResult = await normalizeTSS(upsertedWorkout.id, userId)
        if (tssResult.tss !== null || hasRefusedLoad(activity)) {
          await calculateWorkoutStress(upsertedWorkout.id, userId)
        }
      } catch (error) {
        console.error(
          `[IntervalsService] Failed to normalize TSS for workout ${upsertedWorkout.id}`,
          error
        )
      }

      // Sync stream data if available
      if (activity.stream_types && activity.stream_types.length > 0) {
        try {
          await IntervalsService.syncActivityStream(userId, upsertedWorkout.id, activity.id)
        } catch (error) {
          console.error(
            `[IntervalsService] Failed to sync stream for workout ${upsertedWorkout.id}`,
            error
          )
          // Read them again from the queue, or a failed read leaves the workout without streams.
          await enqueueIntervalsStreamSync({
            userId,
            workoutId: upsertedWorkout.id,
            activityId: String(activity.id)
          }).catch((queueError) =>
            console.error(
              `[IntervalsService] Failed to enqueue stream sync for workout ${upsertedWorkout.id}`,
              queueError
            )
          )
        }
      }
    }

    return upsertedCount
  },

  /**
   * Sync activity stream data including pacing metrics.
   */
  async syncActivityStream(userId: string, workoutId: string, activityId: string) {
    await yieldTaskHeartbeat()

    // Get Intervals integration
    const integration = await prisma.integration.findFirst({
      where: {
        userId: userId,
        provider: 'intervals'
      }
    })

    // Neither comes back, so a queued job must not try again.
    if (!integration) {
      throw new UnrecoverableError('Intervals.icu integration not found')
    }

    const storedWorkout = await prisma.workout.findUnique({
      where: { id: workoutId },
      select: { type: true }
    })
    if (!storedWorkout) {
      throw new UnrecoverableError('Workout not found')
    }

    // Fetch streams from Intervals.icu API
    const streams = await fetchIntervalsActivityStreams(integration, activityId)
    await yieldTaskHeartbeat()

    // Check if we got any stream data
    if (
      !streams.time ||
      !streams.time.data ||
      (Array.isArray(streams.time.data) && streams.time.data.length === 0)
    ) {
      return null
    }

    const dataPoints = (streams.time.data as any[]).length

    // Extract data arrays
    const timeData = (streams.time?.data as number[]) || []
    const distanceData = (streams.distance?.data as number[]) || []
    const velocityData = (streams.velocity?.data as number[]) || []
    const heartrateData = (streams.heartrate?.data as number[]) || null
    const cadenceData = (streams.cadence?.data as number[]) || null
    const wattsData = (streams.watts?.data as number[]) || null
    const altitudeData = (streams.altitude?.data as number[]) || null
    const latlngData = (streams.latlng?.data as Array<[number, number] | null>) ?? null
    const gradeData = (streams.grade?.data as number[]) || null
    const movingData = (streams.moving?.data as boolean[]) || null

    // New streams (2026-01-13)
    const torqueData = (streams.torque?.data as number[]) || null
    const tempData = (streams.temp?.data as number[]) || null
    const respirationData = (streams.respiration?.data as number[]) || null
    const hrvData = (streams.hrv?.data as number[]) || null
    const leftRightBalanceData = (streams.left_right_balance?.data as number[]) || null

    // Calculate Zones: resolve activity-specific settings for the stored workout type.
    // getForActivityType falls back to the default profile when no specific match
    // exists; per-zone missing/empty arrays still fall back to user-level then built-in.
    const activityType =
      typeof storedWorkout.type === 'string' && storedWorkout.type.length > 0
        ? storedWorkout.type
        : null
    const sportProfile = activityType
      ? await sportSettingsRepository.getForActivityType(userId, activityType)
      : await sportSettingsRepository.getDefault(userId)
    let hrZones: any[] = []
    let powerZones: any[] = []

    if (sportProfile) {
      hrZones = Array.isArray((sportProfile as any).hrZones)
        ? ((sportProfile as any).hrZones as any[])
        : []
      powerZones = Array.isArray((sportProfile as any).powerZones)
        ? ((sportProfile as any).powerZones as any[])
        : []
    }

    if (hrZones.length === 0 || powerZones.length === 0) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { hrZones: true, powerZones: true }
      })
      if (hrZones.length === 0) {
        hrZones =
          Array.isArray(user?.hrZones) && user.hrZones.length > 0
            ? (user.hrZones as any[])
            : DEFAULT_HR_ZONES
      }
      if (powerZones.length === 0) {
        powerZones =
          Array.isArray(user?.powerZones) && user.powerZones.length > 0
            ? (user.powerZones as any[])
            : DEFAULT_POWER_ZONES
      }
    }
    await yieldTaskHeartbeat()

    const hrZoneTimes: number[] | null =
      heartrateData && hrZones.length > 0
        ? calculateZoneSeconds(timeData, heartrateData, hrZones, (hr) => hr > 0)
        : null
    await yieldTaskHeartbeat()

    const powerZoneTimes: number[] | null =
      hasReadings(wattsData) &&
      powerZones.length > 0 &&
      hasPowerZonesOfItsSport(activityType, sportProfile)
        ? calculateZoneSeconds(timeData, wattsData, powerZones)
        : null
    await yieldTaskHeartbeat()

    // Calculate pacing metrics
    let lapSplits = null
    let paceVariability = null
    let avgPacePerKm = null
    let pacingStrategy = null
    let surges = null

    if (timeData.length > 0 && distanceData.length > 0) {
      // Calculate lap splits (1km intervals)
      lapSplits = calculateLapSplits(timeData, distanceData, 1000)

      // Calculate pace variability
      if (velocityData.length > 0) {
        paceVariability = calculatePaceVariability(velocityData)

        // Calculate average pace
        const lastTime = timeData[timeData.length - 1]
        const lastDist = distanceData[distanceData.length - 1]
        if (lastTime !== undefined && lastDist !== undefined) {
          avgPacePerKm = calculateAveragePace(lastTime, lastDist)
        }
      }

      // Analyze pacing strategy
      if (lapSplits && lapSplits.length >= 2) {
        pacingStrategy = analyzePacingStrategy(lapSplits)
      }

      // Detect surges
      if (velocityData.length > 20 && timeData.length > 20) {
        surges = detectSurges(velocityData, timeData)
      }
    }
    await yieldTaskHeartbeat()

    const storedPower = wattsData
      ? (await workoutStreamRepository.findWattsByWorkoutIds([workoutId])).get(workoutId)
      : undefined
    // If Intervals summary omitted power metrics (common on some running activities),
    // backfill from the watts stream so downstream AI/context has usable values.
    const streamPowerSummary = summarizePowerFromWatts(wattsData, timeData)
    const storedPowerSummary = storedPower
      ? summarizePowerFromWatts(storedPower.watts, storedPower.time)
      : null
    const streamElevationGain = computeElevationGainFromAltitudeStream(altitudeData)
    await yieldTaskHeartbeat()

    let measured: Workout | null = null
    let isLoadOutdated = false
    // Saved before the streams: storing those checks the elevation gain for a record.
    if (streamPowerSummary || streamElevationGain !== null) {
      const workout = await prisma.workout.findUnique({
        where: { id: workoutId },
        select: {
          ...MEASURED_SELECT,
          type: true,
          maxWatts: true,
          elevationGain: true,
          manuallyEditedFields: true
        }
      })

      if (workout) {
        const updateData: Prisma.WorkoutUpdateInput = {}

        if (streamPowerSummary) {
          for (const field of ['averageWatts', 'maxWatts', 'normalizedPower'] as const) {
            const stored = workout[field]
            // A value of the replaced stream goes with it, one of the provider stays.
            const isFromStoredStream = stored === storedPowerSummary?.[field]
            if (
              (!stored || stored <= 0 || isFromStoredStream) &&
              stored !== streamPowerSummary[field]
            )
              updateData[field] = streamPowerSummary[field]
          }
        }

        // Prefer stream-derived elevation when valid altitude samples exist.
        if (
          streamElevationGain !== null &&
          isPossibleClimb(workout.type, streamElevationGain, workout.durationSec) &&
          workout.elevationGain !== streamElevationGain &&
          !workout.manuallyEditedFields?.includes('elevationGain')
        ) {
          updateData.elevationGain = streamElevationGain
        }

        // Also when an earlier attempt saved the new power but failed to store the streams
        const isPowerReplaced =
          storedPowerSummary !== null &&
          streamPowerSummary !== null &&
          (updateData.normalizedPower ?? workout.normalizedPower) ===
            streamPowerSummary.normalizedPower &&
          streamPowerSummary.normalizedPower !== storedPowerSummary.normalizedPower
        const powerBefore = (field: 'averageWatts' | 'normalizedPower') =>
          isPowerReplaced && workout[field] === streamPowerSummary[field]
            ? storedPowerSummary[field]
            : workout[field] || (storedPowerSummary?.[field] ?? null)
        if (isPowerReplaced) {
          const record = await prisma.workout.findUnique({ where: { id: workoutId } })
          isLoadOutdated = record !== null && (await isDerivedTSS(record))
          if (isLoadOutdated) {
            updateData.intensity = null
            // Marked as an estimate until it is worked out again, so that a sync that is repeated
            // after the new streams were stored still replaces it.
            updateData.tssEstimate = record!.tss
          }
        }

        if (isPowerReplaced || Object.keys(updateData).length > 0) {
          // A sync can empty the summary each time, so the stored stream tells what is news.
          const before: MeasuredWorkout = {
            ...workout,
            averageWatts: powerBefore('averageWatts'),
            normalizedPower: powerBefore('normalizedPower')
          }
          // What no longer fits goes before the streams are stored: a repeated sync finds those
          // unchanged.
          const updated = await prisma.$transaction(async (tx) => {
            // A correction can have been saved since the workout was read
            if (updateData.elevationGain !== undefined) {
              await lockUser(tx, userId)
              const current = await tx.workout.findUnique({
                where: { id: workoutId },
                select: { manuallyEditedFields: true }
              })
              if (current?.manuallyEditedFields?.includes('elevationGain'))
                delete updateData.elevationGain
            }
            const saved = await tx.workout.update({ where: { id: workoutId }, data: updateData })
            await discardAdherenceIfRemeasured(before, saved, tx)
            if (isMeasuredDifferently(before, saved)) {
              // The first recording arrives while a new activity is imported: a run that is still
              // working compares the power itself.
              const statuses = storedPowerSummary ? undefined : ['COMPLETED']
              await workoutRepository.markAnalysisOutdated(workoutId, statuses, tx)
            }
            return saved
          }, USER_LOCK_TRANSACTION)
          measured = updated
          await yieldTaskHeartbeat()
        }
      }
    }

    // Store in database
    await workoutStreamRepository.upsert(workoutId, {
      time: timeData,
      distance: distanceData,
      velocity: velocityData,
      heartrate: heartrateData,
      cadence: cadenceData,
      watts: wattsData,
      altitude: altitudeData,
      latlng: latlngData,
      grade: gradeData,
      moving: movingData,
      torque: torqueData as number[] | null,
      temp: tempData as number[] | null,
      respiration: respirationData as number[] | null,
      hrv: hrvData as number[] | null,
      leftRightBalance: leftRightBalanceData as number[] | null,
      hrZoneTimes: hrZoneTimes as any,
      powerZoneTimes: powerZoneTimes as any,
      lapSplits: lapSplits as any,
      paceVariability,
      avgPacePerKm,
      pacingStrategy: pacingStrategy as any,
      surges: surges as any
    })
    const workoutStream = await workoutStreamRepository.findByWorkoutId(workoutId)
    if (!workoutStream) {
      throw new Error(`Failed to persist streams for workout ${workoutId}`)
    }
    await yieldTaskHeartbeat()

    if (measured && isLoadOutdated) {
      try {
        // Requested first, so that fitness follows the new load also after an interruption
        await scheduleStressRecalculation(userId, measured.date)
        await recalculateDerivedTSS(workoutId, userId)
        await recalculateStressAfterDate(userId, measured.date)
      } catch (error) {
        console.error(`[IntervalsService] Failed to update the load of workout ${workoutId}`, error)
      }
    }

    const load = await prisma.workout.findUnique({
      where: { id: workoutId },
      select: { tss: true, tssEstimate: true }
    })
    // A long workout has no estimate at all until the streams tell its load.
    if (load && (load.tss === null || isEstimatedTSS(load)))
      await updateWorkoutLoad(userId, workoutId)

    // Open pages rendered before the streams arrived, so tell them to read the workout again.
    await publishActivityEvent(userId, {
      scope: 'activity',
      entityType: 'workout',
      entityId: workoutId,
      reason: 'updated'
    })

    return workoutStream
  },

  /**
   * Sync wellness data for a user within a given date range.
   * Chunks the range into yearly batches to handle large histories safely.
   */
  async syncWellness(
    userId: string,
    startDate: Date,
    endDate: Date,
    options: IntervalsSyncOptions = {}
  ) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      }
    })

    if (!integration) {
      throw new Error(`Intervals integration not found for user ${userId}`)
    }

    const timezone = await getUserTimezone(userId)
    // Wellness dates are calendar days, so the range is too: the athlete's local days.
    const localToday = getUserLocalDate(timezone)
    const startDay = toStoredDay(startDate, timezone)
    const requestedEndDay = toStoredDay(endDate, timezone)
    const endDay = requestedEndDay > localToday ? localToday : requestedEndDay

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { weightUnits: true }
    })

    const settings = integration.settings as any
    const readinessScale: string | undefined = settings?.readinessScale || undefined
    const sleepScoreScale = settings?.sleepScoreScale || 'STANDARD'

    const context: Parameters<typeof upsertIntervalsWellnessSnapshot>[2] = {
      readinessScale,
      sleepScoreScale,
      readinessHistory: undefined,
      localToday
    }
    let totalUpsertedCount = 0
    const chunks: { effectiveStart: Date; currentEnd: Date }[] = []
    let chunkEnd = new Date(endDay)
    while (chunkEnd >= startDay) {
      const chunkStart = new Date(chunkEnd)
      chunkStart.setUTCDate(chunkStart.getUTCDate() - 365)
      const effectiveStart = chunkStart < startDay ? startDay : chunkStart
      // Oldest first: a readiness is read from the days before it.
      chunks.unshift({ effectiveStart, currentEnd: chunkEnd })

      chunkEnd = new Date(effectiveStart)
      chunkEnd.setUTCDate(chunkEnd.getUTCDate() - 1)
    }
    const totalChunks = chunks.length

    for (const [index, { effectiveStart, currentEnd }] of chunks.entries()) {
      await yieldTaskHeartbeat()
      const chunkIndex = index + 1

      console.log(
        `[Intervals Sync] Wellness chunk ${chunkIndex}/${totalChunks}: ${effectiveStart.toISOString().split('T')[0]} to ${currentEnd.toISOString().split('T')[0]}`
      )

      const wellnessData = await fetchIntervalsWellness(integration, effectiveStart, currentEnd)

      let chunkUpsertedCount = 0
      // Sort wellness data by date ascending to ensure baseline updates correctly during backfills
      let sortedWellness = [...wellnessData].sort((a, b) => a.id.localeCompare(b.id))

      if (options.skipExisting && sortedWellness.length > 0) {
        const chunkDates = sortedWellness.map((wellness) => {
          const rawDate = new Date(wellness.id)
          return new Date(
            Date.UTC(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), rawDate.getUTCDate())
          )
        })

        const existingWellness = await prisma.wellness.findMany({
          where: {
            userId,
            date: { in: chunkDates }
          },
          select: { date: true }
        })

        const existingKeys = new Set(
          existingWellness.map((entry) => entry.date.toISOString().split('T')[0])
        )

        const beforeCount = sortedWellness.length
        sortedWellness = sortedWellness.filter((wellness) => !existingKeys.has(wellness.id))
        console.log(
          `[Intervals Sync] Skip-existing filtered ${beforeCount - sortedWellness.length} wellness entries in ${effectiveStart.toISOString().split('T')[0]} to ${currentEnd.toISOString().split('T')[0]}`
        )
      }

      if (needsReadinessHistory(readinessScale, sortedWellness)) {
        context.readinessHistory = await loadReadinessHistory(userId, effectiveStart, currentEnd)
      }

      for (const wellness of sortedWellness) {
        await yieldTaskHeartbeat()

        noteRefusedFitness(wellness, context)
        const isChanged = await upsertIntervalsWellnessSnapshot(userId, wellness, context)

        if (isChanged) {
          chunkUpsertedCount++
        }
      }

      totalUpsertedCount += chunkUpsertedCount
      console.log(
        `[Intervals Sync] Wellness chunk ${chunkIndex}/${totalChunks} complete. New or changed entries: ${chunkUpsertedCount}. Total: ${totalUpsertedCount}`
      )
    }

    await applyLatestWeight(userId, context.latestWeight)
    await clearImpossibleFitness(userId, context.refusedDays)

    return totalUpsertedCount
  },

  async ingestWebhookWellnessRecords(
    userId: string,
    records: any[],
    options: {
      mode?: 'wellness' | 'fitness'
    } = {}
  ) {
    if (!Array.isArray(records) || records.length === 0) return 0

    const context: Parameters<typeof upsertIntervalsWellnessSnapshot>[2] =
      await buildIntervalsWellnessContext(userId, records)
    const sortedRecords = [...records].sort((a, b) =>
      String(a?.id || '').localeCompare(String(b?.id || ''))
    )

    let upsertedCount = 0
    for (const record of sortedRecords) {
      noteRefusedFitness(record, context)
      if (options.mode !== 'fitness' && (await isNutritionOnlyWellnessChange(userId, record))) {
        continue
      }

      const isNew =
        options.mode === 'fitness'
          ? await upsertIntervalsFitnessSnapshot(userId, record, context)
          : await upsertIntervalsWellnessSnapshot(userId, record, context)

      if (isNew) upsertedCount++
    }

    await applyLatestWeight(userId, context.latestWeight)
    await clearImpossibleFitness(userId, context.refusedDays)

    return upsertedCount
  },

  /**
   * Sync planned workouts and events for a user within a given date range.
   */
  async syncPlannedWorkouts(
    userId: string,
    startDate: Date,
    endDate: Date,
    options: IntervalsSyncOptions = {}
  ) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      }
    })

    if (!integration) {
      throw new Error(`Intervals integration not found for user ${userId}`)
    }

    const settings = (integration.settings as any) || {}
    const importPlannedWorkouts = settings.importPlannedWorkouts !== false // Default to true

    if (!importPlannedWorkouts) {
      console.log(
        `[Intervals Sync] ⏭️ Skipping planned workout sync for user ${userId} (disabled in settings)`
      )
      // Removals do not depend on the setting.
      await requeueOfflineRemovals(userId, integration.externalUserId)
      return { plannedWorkouts: 0, events: 0, notes: 0 }
    }

    // Before fetching: what is fetched does not know of later edits, published or not.
    const raceVersions = await readRaceVersions(userId)
    const requestedAt = new Date()
    let plannedWorkouts = await fetchIntervalsPlannedWorkouts(integration, startDate, endDate)
    console.log(
      `[Intervals Sync] Retrieved ${plannedWorkouts.length} planned items for ${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`
    )

    // Reconciliation must retain remote IDs even when their imports are skipped.
    const validExternalIds = new Set(plannedWorkouts.map((p) => String(p.id)))

    if (options.skipExisting && plannedWorkouts.length > 0) {
      const externalIds = plannedWorkouts.map((planned) => String(planned.id))
      const [existingPlanned, existingNotes, existingEvents] = await Promise.all([
        prisma.plannedWorkout.findMany({
          where: {
            userId,
            externalId: { in: externalIds }
          },
          select: { externalId: true }
        }),
        prisma.calendarNote.findMany({
          where: {
            userId,
            source: 'intervals',
            externalId: { in: externalIds }
          },
          select: { externalId: true }
        }),
        prisma.event.findMany({
          where: {
            userId,
            source: 'intervals',
            externalId: { in: externalIds }
          },
          select: { externalId: true }
        })
      ])

      const existingIds = new Set([
        ...existingPlanned.map((item) => item.externalId),
        ...existingNotes.map((item) => item.externalId),
        ...existingEvents.map((item) => item.externalId)
      ])

      const beforeCount = plannedWorkouts.length
      plannedWorkouts = plannedWorkouts.filter((planned) => !existingIds.has(String(planned.id)))
      console.log(
        `[Intervals Sync] Skip-existing filtered ${beforeCount - plannedWorkouts.length} planned items in ${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`
      )
    }

    // A response cannot tell us whether items added or changed while waiting for it are gone.
    // Remove local items that no longer exist in Intervals (orphans)
    // This handles deletions/moves that missed webhooks

    // 1. Find potential orphans in PlannedWorkout
    // Only check items that are marked as SYNCED (or default)
    // Pending/Failed items are local-only or waiting for sync, so we keep them.
    const localWorkouts = await prisma.plannedWorkout.findMany({
      where: {
        userId,
        updatedAt: { lt: requestedAt },
        date: { gte: startDate, lte: endDate },
        OR: [{ syncStatus: 'SYNCED' }, { syncStatus: null }]
      },
      select: { externalId: true, completed: true }
    })

    // Create a set of completed workout IDs to prevent deletion
    const completedWorkoutIds = new Set(
      localWorkouts.filter((w) => w.completed).map((w) => w.externalId!)
    )

    // 2. Find potential orphans in CalendarNote
    const localNotes = await prisma.calendarNote.findMany({
      where: {
        userId,
        updatedAt: { lt: requestedAt },
        startDate: { gte: startDate, lte: endDate },
        source: 'intervals'
      },
      select: { externalId: true }
    })

    // 3. Find potential orphans in Event
    const localEvents = await prisma.event.findMany({
      where: {
        userId,
        updatedAt: { lt: requestedAt },
        date: { gte: startDate, lte: endDate },
        source: 'intervals',
        OR: [{ syncStatus: 'SYNCED' }, { syncStatus: null }]
      },
      select: { externalId: true }
    })

    // Collect all local IDs found in this window
    const allLocalIds = new Set([
      ...localWorkouts.map((w) => w.externalId!),
      ...localNotes.map((n) => n.externalId),
      ...localEvents.map((e) => e.externalId!)
    ])

    // Identify orphans (Local IDs NOT present in Remote Response)
    // SAFETY: Only consider numeric IDs as "Intervals IDs".
    // If an ID is non-numeric (e.g. "ai-gen-...", "adhoc-...", or UUID), it is a local workout
    // that hasn't been synced yet, so we MUST NOT delete it.
    const orphans = [...allLocalIds].filter((id) => {
      // If it exists in remote, keep it (not an orphan)
      if (validExternalIds.has(id)) return false

      // SAFETY: Do not delete completed workouts even if they are missing from remote
      // (Intervals often removes completed planned workouts from the calendar)
      if (completedWorkoutIds.has(id)) return false

      // If it's missing from remote, check if it's a local ID
      // Intervals.icu IDs are strictly numeric.
      const isIntervalsId = /^\d+$/.test(id)

      // If it looks like an Intervals ID but is missing, it's a ghost -> Delete (return true)
      // If it's non-numeric, it's local -> Keep (return false)
      return isIntervalsId
    })

    // A race keeps its goals and course when it only moved to a day outside this window.
    const localRaceIds = new Set(localEvents.map((e) => e.externalId))
    const { gone, moved } = await checkMissingRaces(
      integration,
      orphans.filter((id) => localRaceIds.has(id))
    )
    const ghosts = orphans.filter((id) => !localRaceIds.has(id) || gone.includes(id))
    if (!options.skipExisting) plannedWorkouts.push(...moved)

    if (ghosts.length > 0) {
      console.log(
        `[Intervals Sync] 🧹 Reconciliation: Deleting ${ghosts.length} orphaned items (Ghosts) that no longer exist in Intervals.`
      )
      await IntervalsService.deletePlannedWorkouts(userId, ghosts)
    }

    // Fetch existing workouts to preserve local structure (exercises) if remote is text-only
    const externalIds = plannedWorkouts.map((p) => String(p.id))
    const existingWorkouts = await prisma.plannedWorkout.findMany({
      where: {
        userId,
        externalId: { in: externalIds }
      },
      select: IMPORTED_PLAN_SELECT
    })
    const existingMap = new Map(existingWorkouts.map((w) => [w.externalId, w]))
    const removedIds = await findUnconfirmedRemovals(userId)
    const unpublishedRaces = await findUnpublishedRaces(userId, externalIds)
    const deletedNotes = await calendarNoteRepository.findDeletedExternalIds(userId)

    let plannedUpserted = 0
    let eventsUpserted = 0
    let notesUpserted = 0
    let plannedIndex = 0
    const profiles = new Map<string, SportProfile>()
    // Asked for once each: every request loads the profile from Intervals.icu
    const refreshedTypes = new Set<string>()

    for (const planned of plannedWorkouts) {
      await yieldTaskHeartbeat()
      plannedIndex++
      console.log(
        `[Intervals Sync] Processing planned item ${plannedIndex}/${plannedWorkouts.length}: ${planned.id}`
      )

      if (isInternalWeeklyNote(planned)) continue

      if (removedIds.has(String(planned.id)) && !existingMap.has(String(planned.id))) continue
      if (unpublishedRaces.has(String(planned.id))) continue

      const category = planned.category || ''
      const type = planned.type || ''

      // Handle Calendar Notes / Non-Activity Items (Notes, Targets, Holidays, etc.)
      if (
        [
          'NOTE',
          'TARGET',
          'HOLIDAY',
          'SICK',
          'INJURED',
          'SEASON_START',
          'FITNESS_DAYS',
          'SET_EFTP',
          'SET_FITNESS'
        ].includes(category) ||
        ['Note', 'Holiday'].includes(type)
      ) {
        if (deletedNotes.has(String(planned.id))) continue
        const normalizedNote = normalizeIntervalsCalendarNote(planned, userId)

        await calendarNoteRepository.upsert(
          userId,
          'intervals',
          normalizedNote.externalId,
          normalizedNote
        )
        notesUpserted++

        // Ensure it doesn't exist as a PlannedWorkout or Event (if type changed)
        await deleteImportedPlannedWorkouts(userId, [normalizedNote.externalId])
        await deleteImportedEvents(userId, { externalId: normalizedNote.externalId })
        continue
      }

      const plannedSettings = await settingsForIntervalsImport(
        userId,
        planned.type || '',
        profiles,
        refreshedTypes
      )
      const normalizedPlanned = normalizeIntervalsPlannedWorkout(
        planned,
        userId,
        createZoneProfileSnapshot(plannedSettings)
      )

      // Preserve local exercises/instructions if remote has no structure (Text-only sync)
      const existingRecord = existingMap.get(normalizedPlanned.externalId) as any
      keepLocalExercises(existingRecord, normalizedPlanned, plannedSettings)

      const isRace = RACING_CATEGORIES.includes(category)
      if (
        (isRace || raceVersions.has(normalizedPlanned.externalId)) &&
        (await hasRaceChanged(userId, normalizedPlanned.externalId, raceVersions))
      ) {
        continue
      }

      await importPlannedWorkout({
        userId,
        existingRecord,
        normalizedPlanned,
        sportSettings: plannedSettings,
        seenAt: new Date()
      })
      plannedUpserted++

      // Ensure it doesn't exist as a CalendarNote (if type changed)
      await calendarNoteRepository.deleteExternal(userId, 'intervals', [
        normalizedPlanned.externalId
      ])

      if (isRace) {
        const eventData = racingEventData(planned, normalizedPlanned, planned.category!)

        const externalId = planned.id.toString()
        // Its workout can have an unpublished edit, and stays when the race itself was deleted here.
        if (!removedIds.has(externalId) && !isUnpublishedWorkout(existingRecord)) {
          await importRace(userId, externalId, eventData, raceVersions)
          eventsUpserted++
        }
      } else if (category === 'WORKOUT') {
        await deleteFormerRacingEvent(userId, normalizedPlanned.externalId)
      }
    }

    if (notesUpserted > 0) {
      // A note deleted while the import ran may have been written again.
      const deleted = await calendarNoteRepository.findDeletedExternalIds(userId)
      const restored = [...deleted].filter((id) => !deletedNotes.has(id))
      if (restored.length > 0) {
        await calendarNoteRepository.deleteExternal(userId, 'intervals', restored)
      }
    }

    await requeueUnpublishedRaces(userId)
    await requeueOfflineRemovals(userId, integration.externalUserId)

    return { plannedWorkouts: plannedUpserted, events: eventsUpserted, notes: notesUpserted }
  },

  /**
   * Handle activity deletion.
   * If the deleted workout was a canonical workout, promote one of its duplicates.
   */
  async deleteActivity(userId: string, activityId: string) {
    let recalculateFrom: Date | null = null
    let pbTypes: string[] = []
    let promotedId: string | undefined
    let clearedMarker: ClearedBackfillMarker | undefined

    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const workoutToDelete = await tx.workout.findFirst({
        where: { userId, source: 'intervals', externalId: activityId }
      })

      if (!workoutToDelete) return

      recalculateFrom = await promoteBestDuplicate(tx, workoutToDelete, (promoted) => {
        promotedId = promoted
      })
      pbTypes = await pbDetectionService.removeForWorkout(userId, workoutToDelete.id, tx)

      // Finally, delete the workout
      const { plannedWorkoutId } = await tx.workout.delete({
        where: { id: workoutToDelete.id }
      })
      await resetPlanWithoutActivities(tx, plannedWorkoutId)
      if (pbTypes.length > 0 || promotedId) {
        clearedMarker = await pbDetectionService.clearBackfillMarker(userId, tx)
      }
    }, USER_LOCK_TRANSACTION)

    await pbDetectionService.rebuildAfterDeletion(userId, pbTypes, promotedId, clearedMarker)

    if (recalculateFrom) {
      try {
        await recalculateStressAfterDate(userId, recalculateFrom)
      } catch (error) {
        console.error('[IntervalsService] Failed to recalculate training load after delete:', error)
      }
    }
  },

  /**
   * Handle planned workout/event deletion.
   */
  async deletePlannedWorkouts(userId: string, externalIds: string[]) {
    // A race and its workout on the calendar stay together when one of them has an unpublished edit.
    const [unpublishedRaces, workouts] = await Promise.all([
      findUnpublishedRaces(userId, externalIds),
      prisma.plannedWorkout.findMany({
        where: { userId, externalId: { in: externalIds } },
        select: { externalId: true, modifiedLocally: true, syncStatus: true }
      })
    ])
    const unpublishedWorkouts = new Set(
      workouts.filter(isUnpublishedWorkout).map((workout) => workout.externalId)
    )

    await deleteImportedPlannedWorkouts(
      userId,
      externalIds.filter((id) => !unpublishedRaces.has(id))
    )

    await calendarNoteRepository.deleteExternal(userId, 'intervals', externalIds)

    await deleteImportedEvents(userId, {
      externalId: { in: externalIds.filter((id) => !unpublishedWorkouts.has(id)) }
    })
  },

  /**
   * Process a single webhook event.
   */
  async processWebhookEvent(
    userId: string,
    type: string,
    intervalEvent: any,
    retry?: WebhookRetry
  ) {
    const handle = () => IntervalsService._handleWebhookEvent(userId, type, intervalEvent, retry)
    if (type === 'CALENDAR_UPDATED') {
      return refreshFuelingAfterCalendarImport(userId, 'IntervalsWebhook', handle)
    }
    return type.startsWith('ACTIVITY_')
      ? refreshFuelingAfterImport(userId, 'IntervalsWebhook', handle)
      : handle()
  },

  async _handleWebhookEvent(
    userId: string,
    type: string,
    intervalEvent: any,
    retry?: WebhookRetry
  ) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      },
      select: {
        externalUserId: true,
        ingestWorkouts: true,
        settings: true
      }
    })
    // The athlete may have disconnected, or connected another account, since the event was queued.
    const athleteId = intervalEvent?.athlete_id
    if (!integration || (athleteId && String(athleteId) !== integration.externalUserId)) {
      return { handled: false, message: 'The Intervals.icu account is no longer connected' }
    }
    const intervalsSettings = (integration.settings as Record<string, any> | null) || {}
    const wellnessEnabled = shouldIngestWellness(intervalsSettings)

    switch (type) {
      case 'ACTIVITY_UPLOADED':
      case 'ACTIVITY_ANALYZED':
      case 'ACTIVITY_ACHIEVEMENTS':
      case 'ACTIVITY_UPDATED': {
        if (!integration.ingestWorkouts) {
          break
        }

        let activity = intervalEvent.activity
        const activityId = activity?.id ? String(activity.id) : null

        if (!activity || !activityId) {
          // Delta-only worker mode: do not run range pulls on webhook events.
          console.warn(
            `[IntervalsService] ${type} payload missing activity details for user ${userId}; skipping without full sync`
          )
          break
        }

        const hasDate = hasDateForActivityUpsert(activity)
        if (!hasDate) {
          console.warn(
            `[IntervalsService] ${type} payload missing usable activity date for activity ${activityId}; attempting detailed fetch`
          )
        }
        // Without stream_types nothing says whether there are streams to read.
        let detailFailure: unknown
        if (retry || !hasDate || activity.stream_types === undefined) {
          const detail = await fetchDetailedIntervalsActivityIfNeeded(userId, activityId, activity)
          if (retry && detail.gone) {
            await IntervalsService.deleteActivity(userId, activityId)
            break
          }
          if (retry && detail.failure) throw detail.failure
          activity = detail.activity
          detailFailure = detail.failure
        }

        if (await isLeftOutOfImport(userId, activity)) break

        const timezone = await timezoneForActivity(userId, activity)
        const activityDate = parseIntervalsActivityDate(activity, ...timezone)

        // Fast path: payload contains enough data to upsert the workout directly.
        if (activityId && activity && hasDateForActivityUpsert(activity)) {
          // Link to Planned Workout if paired in Intervals.icu
          let pairedPlannedWorkoutId: string | null = null
          if (activity.paired_event_id) {
            const pairedExternalId = String(activity.paired_event_id)
            const plannedWorkout = await prisma.plannedWorkout.findUnique({
              where: {
                userId_externalId: {
                  userId,
                  externalId: pairedExternalId
                }
              },
              select: { id: true }
            })
            pairedPlannedWorkoutId = plannedWorkout?.id ?? null
          }

          const { record } = await upsertIntervalsActivity(userId, activity)

          if (pairedPlannedWorkoutId) {
            await linkWorkoutToPairedPlannedWorkout(userId, record.id, pairedPlannedWorkoutId)
          }

          try {
            const tssResult = await normalizeTSS(record.id, userId)
            if (tssResult.tss !== null || hasRefusedLoad(activity)) {
              await calculateWorkoutStress(record.id, userId)
            }
          } catch (error) {
            console.error(
              `[IntervalsService] Failed to normalize TSS for workout ${record.id}`,
              error
            )
          }

          if (Array.isArray(activity.stream_types) && activity.stream_types.length > 0) {
            try {
              await enqueueIntervalsStreamSync({
                userId,
                workoutId: record.id,
                activityId
              })
            } catch (error) {
              console.error(
                `[IntervalsService] Failed to enqueue stream sync for workout ${record.id}`,
                error
              )
            }
          }
        } else if (activityId && activity) {
          console.warn(
            `[IntervalsService] ${type} activity ${activityId} still lacks a usable date after fallback; applying delta-only patch path`
          )
          // Delta path: apply only fields present in payload, avoiding full range sync.
          const existing = await workoutRepository.getByExternalId(userId, 'intervals', activityId)

          if (existing) {
            const deltaData: any = {}
            const patchDate = parseIntervalsActivityDate(activity, ...timezone)
            if (patchDate) deltaData.date = patchDate

            if (typeof activity.name === 'string') deltaData.title = activity.name
            if (activity.description !== undefined)
              deltaData.description = activity.description || null
            if (typeof activity.type === 'string') deltaData.type = activity.type

            const moving = toNumberOrNull(activity.moving_time)
            const elapsed = toNumberOrNull(activity.elapsed_time)
            const duration = toNumberOrNull(activity.duration)
            if (moving !== null || elapsed !== null || duration !== null) {
              deltaData.durationSec = Math.round(moving || elapsed || duration || 0)
            }

            if (toNumberOrNull(activity.distance) !== null)
              deltaData.distanceMeters = activity.distance
            if (toNumberOrNull(activity.total_elevation_gain) !== null) {
              deltaData.elevationGain = hasInvalidIntervalsElevationMetadata(activity)
                ? null
                : Math.round(activity.total_elevation_gain)
            }

            const avgWatts = activity.icu_average_watts ?? activity.average_watts
            if (toNumberOrNull(avgWatts) !== null)
              deltaData.averageWatts = toRoundedOrNull(avgWatts)

            const maxWatts =
              activity.max_watts ??
              activity.icu_pm_p_max ??
              activity.icu_rolling_p_max ??
              activity.p_max
            if (toNumberOrNull(maxWatts) !== null) deltaData.maxWatts = toRoundedOrNull(maxWatts)

            if (toNumberOrNull(activity.normalized_power) !== null) {
              deltaData.normalizedPower = toRoundedOrNull(activity.normalized_power)
            }
            if (toNumberOrNull(activity.icu_weighted_avg_watts) !== null) {
              deltaData.weightedAvgWatts = toRoundedOrNull(activity.icu_weighted_avg_watts)
            }

            if (toNumberOrNull(activity.average_heartrate) !== null) {
              deltaData.averageHr = toRoundedOrNull(activity.average_heartrate)
            }
            if (toNumberOrNull(activity.max_heartrate) !== null) {
              deltaData.maxHr = toRoundedOrNull(activity.max_heartrate)
            }

            if (toNumberOrNull(activity.average_cadence) !== null) {
              deltaData.averageCadence = toRoundedOrNull(activity.average_cadence)
            }
            if (toNumberOrNull(activity.max_cadence) !== null) {
              deltaData.maxCadence = toRoundedOrNull(activity.max_cadence)
            }

            if (toNumberOrNull(activity.average_speed) !== null) {
              deltaData.averageSpeed = activity.average_speed
            }

            // An impossible load clears the stored one, so that ours takes its place.
            const timedActivity = { ...((existing.rawJson as any) || {}), ...activity }
            if (toNumberOrNull(activity.tss) !== null) {
              deltaData.tss = readIntervalsLoad(timedActivity, 'tss')
            }
            if (toNumberOrNull(activity.icu_training_load) !== null) {
              deltaData.trainingLoad = readIntervalsLoad(timedActivity, 'icu_training_load')
              // The stored TSS came from the old load, and would keep the new one from counting.
              deltaData.tss ??= deltaData.trainingLoad
            }
            if (toNumberOrNull(activity.icu_hrss) !== null) {
              deltaData.hrLoad = readIntervalsLoad(timedActivity, 'icu_hrss')
            }
            if (toNumberOrNull(activity.trimp) !== null) {
              deltaData.trimp = toRoundedOrNull(readIntervalsLoad(timedActivity, 'trimp'))
            }

            const intensity = normalizeIntensityValue(activity)
            if (intensity !== null) deltaData.intensity = intensity

            if (toNumberOrNull(activity.icu_joules) !== null) {
              deltaData.kilojoules = Math.round(activity.icu_joules / 1000)
            }

            if (toNumberOrNull(activity.icu_ctl) !== null)
              deltaData.ctl = readIntervalsFitness(activity.icu_ctl)
            if (toNumberOrNull(activity.icu_atl) !== null)
              deltaData.atl = readIntervalsFitness(activity.icu_atl)
            if (toNumberOrNull(activity.perceived_exertion) !== null) {
              deltaData.rpe = toRoundedOrNull(activity.perceived_exertion)
            } else if (toNumberOrNull(activity.icu_rpe) !== null) {
              deltaData.rpe = toRoundedOrNull(activity.icu_rpe)
            }
            if (toNumberOrNull(activity.session_rpe) !== null) {
              deltaData.sessionRpe = toRoundedOrNull(activity.session_rpe)
            }
            if (toNumberOrNull(activity.feel) !== null)
              deltaData.feel = 6 - Math.round(activity.feel)
            if (toNumberOrNull(activity.calories) !== null) {
              deltaData.calories = toRoundedOrNull(activity.calories)
            }
            if (toNumberOrNull(activity.elapsed_time) !== null) {
              deltaData.elapsedTimeSec = toRoundedOrNull(activity.elapsed_time)
            }

            deltaData.rawJson = {
              ...((existing.rawJson as any) || {}),
              ...(activity || {})
            }

            if (Object.prototype.hasOwnProperty.call(activity || {}, 'tags')) {
              deltaData.tags = mergeWorkoutTags((existing.tags as string[]) || [], {
                incomingIntervalsTags: activity.tags
              })
            }

            if (Object.keys(deltaData).length > 0) {
              await workoutRepository.updateFromImport(existing.id, (stored) => ({
                ...deltaData,
                ...(deltaData.tags && {
                  tags: mergeWorkoutTags(stored.tags, { incomingIntervalsTags: activity.tags })
                })
              }))
              await updateWorkoutLoad(
                userId,
                existing.id,
                { from: existing.date, to: deltaData.date },
                hasRefusedLoad(timedActivity)
              )
            }
          } else {
            // Delta-only worker mode: create a minimal local record when date exists.
            if (activityDate) {
              const normalized = normalizeIntervalsWorkout(
                {
                  ...activity,
                  id: activityId,
                  start_date_local: activity.start_date_local || activity.start_date,
                  name: activity.name || 'Unnamed Activity',
                  type: activity.type || 'Other',
                  moving_time: Number(
                    activity.moving_time || activity.elapsed_time || activity.duration || 0
                  ),
                  elapsed_time: Number(
                    activity.elapsed_time || activity.moving_time || activity.duration || 0
                  ),
                  duration: Number(
                    activity.duration || activity.moving_time || activity.elapsed_time || 0
                  )
                } as any,
                userId,
                ...timezone
              )

              const { record } = await workoutRepository.upsert(
                userId,
                'intervals',
                normalized.externalId,
                normalized,
                normalized
              )
              await updateWorkoutLoad(userId, record.id)
            } else {
              if (detailFailure) throw detailFailure
              console.warn(
                `[IntervalsService] ${type} has unknown activity date for ${activityId}; skipping without full sync`
              )
            }
          }
        }

        await triggerWorkoutDeduplicationIfEnabled(userId)
        break
      }

      case 'APP_SCOPE_CHANGED': {
        const deauthorized = Boolean(intervalEvent?.deauthorized)
        if (deauthorized) {
          await prisma.integration.updateMany({
            where: {
              userId,
              provider: 'intervals'
            },
            data: {
              syncStatus: 'FAILED',
              errorMessage: 'Intervals authorization changed/deauthorized. Reconnect integration.'
            }
          })
        }
        break
      }

      case 'WELLNESS_UPDATED':
        if (wellnessEnabled) {
          const records = Array.isArray(intervalEvent?.records) ? intervalEvent.records : []
          if (records.length > 0) {
            await IntervalsService.ingestWebhookWellnessRecords(userId, records, {
              mode: 'wellness'
            })
          }
          await triggerReadinessCheckIfNeeded(userId)
        }
        break

      case 'FITNESS_UPDATED': {
        if (wellnessEnabled) {
          const records = Array.isArray(intervalEvent?.records) ? intervalEvent.records : []
          if (records.length > 0) {
            await IntervalsService.ingestWebhookWellnessRecords(userId, records, {
              mode: 'fitness'
            })
          }
          // Follows each activity and brings nothing that the advice of the day is renewed for.
        }
        break
      }

      case 'ACTIVITY_DELETED': {
        if (!integration.ingestWorkouts) break

        const deletedActivityId = intervalEvent.activity?.id || intervalEvent.id
        if (deletedActivityId) {
          await IntervalsService.deleteActivity(userId, deletedActivityId.toString())
        }
        break
      }

      case 'CALENDAR_UPDATED': {
        const importPlannedWorkouts = intervalsSettings.importPlannedWorkouts !== false
        const changedEvents = Array.isArray(intervalEvent.events) ? intervalEvent.events : []
        const deletedEvents = intervalEvent.deleted_events || []
        if (!importPlannedWorkouts) {
          const skipped = changedEvents.length + deletedEvents.length
          if (skipped > 0) {
            console.log(
              `[Intervals Webhook] Skipping ${skipped} planned workout changes (import disabled)`
            )
          }
          break
        }

        if (deletedEvents.length > 0) {
          const deletedIds = getIntervalsDeletedEventIds(deletedEvents)
          await IntervalsService.deletePlannedWorkouts(userId, deletedIds)
        }

        if (changedEvents.length > 0) {
          const deletedLater =
            retry && athleteId ? await laterCalendarDeletions(retry, athleteId) : null
          const externalIds = changedEvents
            .map((e: any) => (e?.id != null ? String(e.id) : null))
            .filter((id: string | null): id is string => !!id)

          // Before the removals: a race that is deleted here from now on no longer has its version.
          const raceVersions = await readRaceVersions(userId, externalIds)
          const existingWorkouts = await prisma.plannedWorkout.findMany({
            where: {
              userId,
              externalId: { in: externalIds }
            },
            select: IMPORTED_PLAN_SELECT
          })
          const existingMap = new Map(existingWorkouts.map((w) => [w.externalId, w]))
          const removedIds = await findUnconfirmedRemovals(userId)
          const unpublishedRaces = await findUnpublishedRaces(userId, externalIds)
          const deletedNotes = await calendarNoteRepository.findDeletedExternalIds(userId)

          for (const planned of changedEvents) {
            if (!planned?.id || deletedLater?.has(String(planned.id))) continue
            if (isInternalWeeklyNote(planned)) continue
            if (removedIds.has(String(planned.id)) && !existingMap.has(String(planned.id))) continue
            if (unpublishedRaces.has(String(planned.id))) continue

            const category = planned.category || ''
            const workoutType = planned.type || ''

            if (
              [
                'NOTE',
                'TARGET',
                'HOLIDAY',
                'SICK',
                'INJURED',
                'SEASON_START',
                'FITNESS_DAYS',
                'SET_EFTP',
                'SET_FITNESS'
              ].includes(category) ||
              ['Note', 'Holiday'].includes(workoutType)
            ) {
              if (deletedNotes.has(String(planned.id))) continue
              const normalizedNote = normalizeIntervalsCalendarNote(planned, userId)

              await calendarNoteRepository.upsert(
                userId,
                'intervals',
                normalizedNote.externalId,
                normalizedNote
              )

              await deleteImportedPlannedWorkouts(userId, [normalizedNote.externalId])
              await deleteImportedEvents(userId, { externalId: normalizedNote.externalId })
              raceVersions.delete(normalizedNote.externalId)
              continue
            }

            const plannedSettings = await getPlanningSettings(userId, planned.type)
            const normalizedPlanned = normalizeIntervalsPlannedWorkout(
              planned,
              userId,
              createZoneProfileSnapshot(plannedSettings)
            )

            let existingRecord = existingMap.get(normalizedPlanned.externalId) as any
            if (!existingRecord && hasHumangoSignature(planned)) {
              const reconciliationCandidates = await prisma.plannedWorkout.findMany({
                where: {
                  userId,
                  date: normalizedPlanned.date,
                  title: normalizedPlanned.title,
                  type: normalizedPlanned.type,
                  startTime: normalizedPlanned.startTime
                },
                select: IMPORTED_PLAN_SELECT
              })

              const humangoCandidates = reconciliationCandidates.filter((candidate: any) =>
                hasHumangoSignature(candidate?.rawJson)
              )

              if (humangoCandidates.length === 1) {
                existingRecord = humangoCandidates[0]
                console.log(
                  `[Intervals Sync] ${JSON.stringify(
                    buildHumangoReconciliationLogPayload({
                      userId,
                      date: normalizedPlanned.date.toISOString(),
                      type: normalizedPlanned.type,
                      startTime:
                        normalizedPlanned.startTime || getIntervalsPlannedStartTime(planned),
                      incomingExternalId: normalizedPlanned.externalId,
                      incomingUid: planned?.uid ? String(planned.uid) : null,
                      matchedPlannedWorkoutId: existingRecord.id,
                      previousExternalId: existingRecord.externalId,
                      previousUid:
                        existingRecord?.rawJson &&
                        typeof existingRecord.rawJson === 'object' &&
                        'uid' in existingRecord.rawJson
                          ? String((existingRecord.rawJson as any).uid)
                          : null,
                      reason: 'matched_single_humango_candidate'
                    })
                  )}`
                )
              } else if (humangoCandidates.length > 1) {
                console.warn(
                  `[Intervals Sync] ${JSON.stringify(
                    buildHumangoReconciliationLogPayload({
                      userId,
                      date: normalizedPlanned.date.toISOString(),
                      type: normalizedPlanned.type,
                      startTime:
                        normalizedPlanned.startTime || getIntervalsPlannedStartTime(planned),
                      incomingExternalId: normalizedPlanned.externalId,
                      incomingUid: planned?.uid ? String(planned.uid) : null,
                      reason: `skipped_ambiguous_humango_candidates:${humangoCandidates.length}`
                    })
                  )}`
                )
              }
            }
            keepLocalExercises(existingRecord, normalizedPlanned, plannedSettings)

            const isRace = RACING_CATEGORIES.includes(category)
            if (
              (isRace || raceVersions.has(normalizedPlanned.externalId)) &&
              (await hasRaceChanged(userId, normalizedPlanned.externalId, raceVersions))
            ) {
              continue
            }
            await importPlannedWorkout({
              userId,
              existingRecord,
              normalizedPlanned,
              sportSettings: plannedSettings,
              seenAt: new Date()
            })

            await calendarNoteRepository.deleteExternal(userId, 'intervals', [
              normalizedPlanned.externalId
            ])

            if (isRace) {
              const eventData = racingEventData(planned, normalizedPlanned, category)

              const externalId = planned.id.toString()
              if (!removedIds.has(externalId) && !isUnpublishedWorkout(existingRecord)) {
                await importRace(userId, externalId, eventData, raceVersions)
              }
            } else if (category === 'WORKOUT') {
              await deleteFormerRacingEvent(userId, normalizedPlanned.externalId)
              if (await hasRaceChanged(userId, normalizedPlanned.externalId, raceVersions)) {
                raceVersions.delete(normalizedPlanned.externalId)
              }
            }
          }
        }

        // Delta-only worker mode: no full calendar pulls from webhook events.
        break
      }

      default:
        console.log(`[IntervalsService] Unhandled webhook event type: ${type}`)
        return { handled: false, message: `Unhandled event type: ${type}` }
    }
    return { handled: true, message: `Processed ${type}` }
  }
}
