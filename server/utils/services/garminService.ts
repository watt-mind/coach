import { AbortTaskRunError } from '@trigger.dev/sdk/v3'
import { Prisma } from '@prisma/client'
import type { Integration, Wellness } from '@prisma/client'
import { getCurrentTaskExecution, registerTaskHandler } from '../task-registry'
import { prisma } from '../db'
import { calculateWorkoutStress } from '../calculate-workout-stress'
import { normalizeTSS } from '../normalize-tss'
import { hasEditedTss, isEstimatedTSS } from '../workout-edits'
import { writeSyncStatus } from '../integration-sync-status'
import { GARMIN_HISTORY_NOT_SHARED_MESSAGE } from '../../../shared/garmin'
import { refreshFuelingAfterImport, withFuelingRefresh } from '../nutrition/refresh-stored-fueling'
import { toPrismaInputJsonValue } from '../prisma-json'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { workoutRepository } from '../repositories/workoutRepository'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import {
  fetchGarminActivityFile,
  fetchGarminActivityFileByCallbackUrl,
  fetchGarminActivities,
  fetchGarminBodyComps,
  fetchGarminDailies,
  fetchGarminHRV,
  fetchGarminSleeps,
  fetchGarminUserMetrics,
  fetchGarminUserPermissions,
  GarminAuthorizationRejectedError,
  buildGarminTimeSlices,
  isGarminDownloadTokenError,
  reconcileGarminScopes,
  refreshGarminIntegrationPermissions,
  requestGarminBackfill,
  serializeGarminScopes,
  type GarminBackfillType
} from '../garmin'
import {
  parseFitFile,
  normalizeFitSession,
  splitFitSessions,
  reconstructSessionFromRecords,
  extractFitStreams,
  extractFitExtrasMeta,
  type FitData
} from '../fit'
import { completeLinkedPlan } from '../planned-workout-linking'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { triggerWorkoutDeduplicationIfEnabled } from '../trigger-workout-deduplication'
import { shouldIngestActivities, shouldIngestWellness } from '../integration-settings'
import { normalizeGarminActivityType } from '../activity-mapping'
import { isRunningCadenceFamily, workoutCadenceScale } from '../../../shared/cadence'
import { bodyMeasurementService } from './bodyMeasurementService'
import { normalizeStressScoreForStorage } from '../wellness'
import { parseCalendarDate } from '../date'
import crypto from 'crypto'

function normalizeDeviceName(name: unknown): string | null {
  if (typeof name !== 'string') return null
  const trimmed = name.trim()
  if (!trimmed) return null
  if (trimmed.toLowerCase() === 'unknown') return null
  return trimmed
}

function inferDeviceNameFromFitData(fitData: any): string | null {
  const infos = Array.isArray(fitData?.device_infos) ? fitData.device_infos : []
  for (const info of infos) {
    const candidate =
      normalizeDeviceName(info?.product_name) ||
      normalizeDeviceName(info?.productName) ||
      normalizeDeviceName(info?.name) ||
      normalizeDeviceName(info?.device_name) ||
      normalizeDeviceName(info?.deviceName)

    if (candidate) return candidate
  }
  return null
}

class UnreadableGarminFile extends Error {}

async function parseDownloadedFit(buffer: Buffer) {
  try {
    const data = await parseFitFile(buffer)
    if (!data.sessions?.length && !data.records?.length) throw new Error('Empty FIT activity')
    return data
  } catch (cause) {
    throw new UnreadableGarminFile('Cannot parse Garmin activity file', { cause })
  }
}

/** Drop large FIT arrays so V8 can reclaim memory after stream upsert. */
function releaseFitData(fitData: FitData | null | undefined) {
  if (!fitData) return
  for (const key of ['records', 'sessions', 'laps', 'events', 'device_infos'] as const) {
    const value = fitData[key]
    if (Array.isArray(value)) value.length = 0
  }
}

function normalizeUtcDateFromTimestamp(
  timestampSeconds: number,
  offsetSeconds?: number | null
): Date | null {
  if (!Number.isFinite(timestampSeconds)) return null

  const effectiveMs =
    typeof offsetSeconds === 'number' && Number.isFinite(offsetSeconds)
      ? (timestampSeconds + offsetSeconds) * 1000
      : timestampSeconds * 1000

  const date = new Date(effectiveMs)
  if (Number.isNaN(date.getTime())) return null

  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

function toFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** An activity entered by hand can come without a duration, but with a distance and a speed. */
function garminDurationSec(record: any): number | undefined {
  const reported = toFiniteNumber(record.durationInSeconds)
  if (reported !== null) return reported
  const distance = toFiniteNumber(record.distanceInMeters)
  const speed = toFiniteNumber(record.averageSpeedInMetersPerSecond)
  return distance && speed && distance > 0 && speed > 0 ? Math.round(distance / speed) : undefined
}

/** The readings of a day by the part of it that they came in. */
type DaySampleParts = Record<string, { sum: number; count: number }>

function clampPercentage(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function extractGarminNumericMetric(
  record: Record<string, unknown>,
  keys: string[]
): number | null {
  for (const key of keys) {
    const candidate = record[key]
    const direct = toFiniteNumber(candidate)
    if (direct !== null) return direct

    if (candidate && typeof candidate === 'object') {
      const nestedValue = toFiniteNumber((candidate as Record<string, unknown>).value)
      if (nestedValue !== null) return nestedValue
    }
  }

  return null
}

export { isExternalAccountConflict as isGarminExternalUserIdConflict } from '../integration-conflict'

/**
 * Garmin Push list keys per Health API (preferred first), plus legacy aliases we
 * historically looked for so existing payloads keep working.
 */
export function extractGarminPushList(payload: unknown, ...keys: string[]): any[] {
  if (!payload || typeof payload !== 'object') return []
  const record = payload as Record<string, unknown>

  for (const key of keys) {
    const value = record[key]
    if (Array.isArray(value) && value.length > 0) return value
  }
  for (const key of keys) {
    const value = record[key]
    if (Array.isArray(value)) return value
  }
  return []
}

// Garmin Push API sends lists of records. Health API keys come first, legacy aliases after them.
const GARMIN_PUSH_KEYS = {
  dailies: ['dailies'],
  sleeps: ['sleeps'],
  hrv: ['hrv'],
  activities: ['activities', 'manuallyUpdatedActivities'],
  activityFiles: ['activityFiles'],
  bodyComps: ['bodyComps', 'bodyComposition'],
  pulseOx: ['pulseox', 'pulseOx'],
  respiration: ['allDayRespiration', 'respiration'],
  stress: ['stressDetails', 'stress'],
  userMetrics: ['userMetrics'],
  moveIQ: ['moveIQActivities', 'moveiq']
}
const GARMIN_PUSH_LISTS = Object.values(GARMIN_PUSH_KEYS)

/** The summary lists of a push, separated by Garmin user. Records without a user are left out. */
function splitGarminPushByUser(payload: any): Map<string, Record<string, any[]>> {
  const deliveries = new Map<string, Record<string, any[]>>()
  for (const key of GARMIN_PUSH_LISTS.flat()) {
    if (!Array.isArray(payload?.[key])) continue
    for (const record of payload[key]) {
      const externalUserId = typeof record?.userId === 'string' ? record.userId.trim() : ''
      if (!externalUserId) continue
      const delivery = deliveries.get(externalUserId) ?? {}
      deliveries.set(externalUserId, delivery)
      ;(delivery[key] ??= []).push(record)
    }
  }
  return deliveries
}

export function extractGarminSpO2Percentage(record: Record<string, unknown> | null | undefined) {
  if (!record || typeof record !== 'object') return null

  const directSpO2 = extractGarminNumericMetric(record, [
    'averagePulseOx',
    'averageSpo2',
    'avgPulseOx',
    'avgSpo2',
    'pulseOx',
    'spo2'
  ])

  if (directSpO2 !== null) {
    return Math.round(directSpO2 * 10) / 10
  }

  const sleepSamples = record.timeOffsetSleepSpo2
  if (!sleepSamples || typeof sleepSamples !== 'object' || Array.isArray(sleepSamples)) {
    return null
  }

  const values = Object.values(sleepSamples)
    .map((value) => toFiniteNumber(value))
    .filter((value): value is number => value !== null)

  if (values.length === 0) return null

  const average = values.reduce((sum, value) => sum + value, 0) / values.length
  return Math.round(average * 10) / 10
}

export function extractGarminReadinessScore(record: Record<string, unknown> | null | undefined) {
  if (!record || typeof record !== 'object') return null

  const readiness = extractGarminNumericMetric(record, [
    'trainingReadinessScore',
    'trainingReadiness',
    'readinessScore',
    'readiness',
    'training_ready_score'
  ])

  if (readiness === null) return null

  // Garmin always reports a percentage, so 10 means 10/100 and not 10/10.
  return Math.max(1, Math.round(clampPercentage(readiness) / 10))
}

/**
 * Garmin's Activity summary exposes distinct average/max cadence fields per sport family:
 * cycling (`...BikeCadenceInRoundsPerMinute`), running (`...RunCadenceInStepsPerMinute`), and
 * swimming (`...SwimCadenceInStrokesPerMinute`). Our Workout model only stores one generic
 * averageCadence/maxCadence pair, so pick the source field pair based on the activity's
 * normalized sport (see `normalizeGarminActivityType`). Cycling (including virtual/mountain
 * biking) keeps the original bike-field-only behavior; anything else that isn't running or
 * swimming has no documented cadence fields and yields null, same as before this fix.
 */
export function extractGarminActivityCadence(
  record: Record<string, unknown> | null | undefined,
  normalizedType: string
): { average: number | null; max: number | null } {
  if (!record || typeof record !== 'object') return { average: null, max: null }

  if (isRunningCadenceFamily(normalizedType)) {
    return {
      average: extractGarminNumericMetric(record, ['averageRunCadenceInStepsPerMinute']),
      max: extractGarminNumericMetric(record, ['maxRunCadenceInStepsPerMinute'])
    }
  }

  if (normalizedType === 'Swim') {
    return {
      average: extractGarminNumericMetric(record, ['averageSwimCadenceInStrokesPerMinute']),
      max: extractGarminNumericMetric(record, ['maxSwimCadenceInStrokesPerMinute'])
    }
  }

  return {
    average: extractGarminNumericMetric(record, ['averageBikeCadenceInRoundsPerMinute']),
    max: extractGarminNumericMetric(record, ['maxBikeCadenceInRoundsPerMinute'])
  }
}

/**
 * Garmin's Stress Details schema exposes an absolute Body Battery *level* sampled
 * throughout the day via `timeOffsetBodyBatteryValues` (a map of seconds-since-start-of-day
 * to a 0-100 battery reading), the same shape as `timeOffsetSleepSpo2`. Body Battery is
 * highest right after sleep/rest and drains through the day with activity and stress, so the
 * peak sampled value is the best documented proxy for "how recovered" the user was that day.
 */
function extractGarminBodyBatteryPeakFromTimeSeries(value: unknown): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const values = Object.values(value as Record<string, unknown>)
    .map((entry) => toFiniteNumber(entry))
    .filter((entry): entry is number => entry !== null)

  if (values.length === 0) return null

  return Math.max(...values)
}

export function extractGarminBodyBatteryScore(record: Record<string, unknown> | null | undefined) {
  if (!record || typeof record !== 'object') return null

  // Preferred source: Garmin Stress Details' documented time-series field. This carries an
  // absolute Body Battery level (not a delta), so it maps directly onto our 0-100 recovery scale.
  const timeSeriesPeak = extractGarminBodyBatteryPeakFromTimeSeries(
    record.timeOffsetBodyBatteryValues
  )
  if (timeSeriesPeak !== null) {
    return clampPercentage(timeSeriesPeak)
  }

  // Garmin Daily Summary's documented fields only expose the amount of Body Battery charged
  // and drained over the day (deltas), not an absolute level. Derive a recovery percentage
  // centered on a neutral 50: a net-positive day (charged > drained) moves the score up toward
  // 100, a net-negative day moves it down toward 0. Charged/drained are each roughly 0-100, so
  // halving the net keeps the result within the 0-100 recovery range before clamping.
  const chargedValue = extractGarminNumericMetric(record, ['bodyBatteryChargedValue'])
  const drainedValue = extractGarminNumericMetric(record, ['bodyBatteryDrainedValue'])
  if (chargedValue !== null || drainedValue !== null) {
    const netChange = (chargedValue ?? 0) - (drainedValue ?? 0)
    return clampPercentage(50 + netChange / 2)
  }

  // Legacy/non-standard field names some earlier payload shapes used before this extractor was
  // aligned with the documented Garmin Health API models. Kept as a fallback so any
  // already-integrated data source that only ever sent these keeps working (CW-96).
  const legacyBodyBattery = extractGarminNumericMetric(record, [
    'bodyBatteryMostRecentValue',
    'bodyBatteryCurrentValue',
    'bodyBatteryEndingValue',
    'bodyBatteryValue',
    'bodyBattery',
    'bodyBatteryHighestValue',
    'bodyBatteryMaxValue'
  ])

  if (legacyBodyBattery !== null) {
    return clampPercentage(legacyBodyBattery)
  }

  // Some Garmin devices surface readiness-style recovery metrics without a body battery field.
  // Use that score as the best available recovery proxy so REC does not stay empty.
  const readinessFallback = extractGarminNumericMetric(record, [
    'trainingReadinessScore',
    'trainingReadiness',
    'recoveryScore',
    'readinessScore',
    'readiness'
  ])

  return readinessFallback !== null ? clampPercentage(readinessFallback) : null
}

/**
 * Outcome of a `startBackfill` run (CW-95).
 * - `no-integration`: the user has no Garmin integration, nothing was requested.
 * - `failed`: every backfill request failed.
 * - `history-not-shared`: every request was rejected because the user did not grant
 *   historical data export, which no retry can change (CW-1051).
 * - `partial`: at least one type succeeded and at least one failed.
 * - `success`: every type was accepted by Garmin.
 */
export type GarminBackfillStatus =
  'success' | 'partial' | 'failed' | 'no-integration' | 'history-not-shared'

export { GARMIN_HISTORY_NOT_SHARED_MESSAGE }

/**
 * `errorMessage` for a routine status write. The missing-history explanation stays until the
 * athlete reconnects, so `undefined` (leave as is) is returned while it is there.
 */
async function unlessHistoryNotShared(integrationId: string, errorMessage: string | null) {
  const current = await prisma.integration.findUnique({
    where: { id: integrationId },
    select: { errorMessage: true }
  })
  return current?.errorMessage === GARMIN_HISTORY_NOT_SHARED_MESSAGE ? undefined : errorMessage
}

function isHistoryPermissionFailure({ error }: GarminBackfillTypeFailure): boolean {
  return error.includes('(412)') && error.includes('HISTORICAL_DATA_EXPORT')
}

export interface GarminBackfillTypeFailure {
  type: GarminBackfillType
  error: string
}

function garminStatus(error: unknown) {
  const response = error as { statusCode?: number; status?: number } | null
  return (
    response?.statusCode ??
    response?.status ??
    Number(/^Garmin (?:Backfill )?API error \((\d{3})\)/.exec(errorText(error))?.[1])
  )
}

type RecoveryRange = {
  startTimestamp: number
  endTimestamp: number
  types: GarminBackfillType[]
}

export interface GarminBackfillResult {
  status: GarminBackfillStatus
  /** Types Garmin accepted a backfill request for (409 "already requested" counts as accepted). */
  requested: GarminBackfillType[]
  /** Types whose backfill request failed, with the error message per type. */
  failed: GarminBackfillTypeFailure[]
}

/** The Garmin connections that the records of an admin event are about. */
async function findIntegrationsOfRecords(records: any[]) {
  const externalUserIds = Array.from(
    new Set(
      records
        .map((record) => (typeof record?.userId === 'string' ? record.userId.trim() : ''))
        .filter(Boolean)
    )
  )
  if (externalUserIds.length === 0) return []

  return prisma.integration.findMany({
    where: { provider: 'garmin', externalUserId: { in: externalUserIds } }
  })
}

/** The records that belong to one of the given Garmin users. */
function recordsOf(records: any[], externalUserIds: string[]) {
  const ids = new Set(externalUserIds)
  return records.filter(
    (record) => typeof record?.userId === 'string' && ids.has(record.userId.trim())
  )
}

export interface GarminAdminEvents {
  deregistrations: any[]
  userPermissionsChange: any[]
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Throws when Garmin gives no clear answer. */
async function deleteRejectedIntegration(integration: Integration) {
  let current: Integration | null = integration
  // A token stored during the check, by a refresh or a reconnect, has to be checked as well.
  for (let attempt = 0; current && attempt < 3; attempt++) {
    try {
      await fetchGarminUserPermissions(current)
      return 'ignored'
    } catch (error) {
      if (!(error instanceof GarminAuthorizationRejectedError)) throw error
    }
    const { count } = await prisma.integration.deleteMany({
      where: { id: current.id, accessToken: current.accessToken }
    })
    if (count > 0) return 'deleted'
    current = await prisma.integration.findUnique({ where: { id: current.id } })
  }
  if (!current) return 'deleted'
  throw new Error('the connection kept changing')
}

/** Whether Garmin describes the activity as a multisport activity or as a part of one. */
function isMultisportSummary(summary: any): boolean {
  return Boolean(summary?.parentSummaryId) || summary?.isParent === true
}

export const GarminService = {
  /**
   * Process a single webhook payload (Push API).
   */
  async processWebhookEvent(
    payload: any,
    context?: {
      query?: Record<string, any> | null
      headers?: Record<string, any> | null
      /** Receives the admin events Garmin gave no clear answer about, to try again later. */
      retryAdminEvents?: (events: GarminAdminEvents) => Promise<void>
      updateRetryPayload?: (payload: Record<string, unknown>) => Promise<void>
    }
  ) {
    console.log('[GarminService] Processing webhook payload:', Object.keys(payload))
    const pullToken = this.extractPullToken(payload, context)

    const deregistrations = Array.isArray(payload?.deregistrations) ? payload.deregistrations : []
    const userPermissionsChange = Array.isArray(payload?.userPermissionsChange)
      ? payload.userPermissionsChange
      : []

    // One delivery can hold records of several athletes.
    const deliveries = splitGarminPushByUser(payload)
    const hasSummaryData = GARMIN_PUSH_LISTS.some(
      (keys) => extractGarminPushList(payload, ...keys).length > 0
    )

    const { deleted, ignored, ...deregistration } =
      await this.processDeregistrations(deregistrations)
    const { updated, ...permissionChange } =
      await this.processUserPermissionChanges(userPermissionsChange)
    const failures = [...deregistration.failures, ...permissionChange.failures]
    // Handed over before the summaries, so a failing summary does not lose the retry.
    if (failures.length > 0) {
      await context?.retryAdminEvents?.({
        deregistrations: recordsOf(deregistrations, deregistration.unconfirmed),
        userPermissionsChange: recordsOf(userPermissionsChange, permissionChange.unconfirmed)
      })
    }
    // Thrown only after the summaries of the same payload are stored.
    const adminError =
      failures.length > 0 ? new Error(`Garmin admin events: ${failures.join('; ')}`) : null

    if (!hasSummaryData) {
      if (adminError) throw adminError
      if (deregistrations.length > 0 || userPermissionsChange.length > 0) {
        return {
          handled: ignored === 0 || deleted + updated > 0,
          message:
            `Processed Garmin admin events: ${deleted} deregistrations, ${updated} permission updates` +
            (ignored > 0
              ? `, ${ignored} deregistrations ignored because Garmin still accepts the connection`
              : '')
        }
      }
      return { handled: false, message: 'No recognized Garmin summary/admin event in payload' }
    }

    if (deliveries.size === 0) {
      if (adminError) throw adminError
      return { handled: false, message: 'No userId found in payload' }
    }

    // One athlete's failure is thrown only after the records of the others are stored.
    const messages: string[] = []
    const unknownIds: string[] = []
    const summaryErrors: unknown[] = []
    const unreadable = new Set<unknown>()
    for (const [externalUserId, delivery] of deliveries) {
      try {
        const message = await this.processUserSummaries(
          externalUserId,
          delivery,
          pullToken,
          unreadable
        )
        if (message) messages.push(message)
        else unknownIds.push(externalUserId)
      } catch (error) {
        console.error('[GarminService] Error processing webhook:', error)
        summaryErrors.push(error)
      }
    }

    const errors = adminError ? [...summaryErrors, adminError] : summaryErrors
    if (errors.length && unreadable.size) {
      // The per-athlete lists contain the original records from this delivery.
      await context?.updateRetryPayload?.({
        ...payload,
        activityFiles: payload.activityFiles.filter((file: unknown) => !unreadable.has(file))
      })
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) {
      throw new AggregateError(errors, errors.map(errorText).join('; '))
    }

    if (messages.length === 0) {
      return {
        handled: false,
        message: `No integration found for Garmin ID: ${unknownIds.join(', ')}`
      }
    }
    return {
      handled: true,
      message:
        messages.join('; ') +
        (unknownIds.length > 0 ? ` (${unknownIds.length} athletes without a connection)` : '')
    }
  },

  /** Stores the summaries of one Garmin user. Returns null when no connection matches the user. */
  async processUserSummaries(
    externalUserId: string,
    payload: any,
    pullToken: string | null,
    unreadable?: Set<unknown>
  ) {
    const integrations = await prisma.integration.findMany({
      where: { externalUserId, provider: 'garmin' }
    })
    if (integrations.length > 1) {
      const mappedUserIds = integrations.map((integration) => integration.userId)
      console.error('[GarminService] Duplicate Garmin external user mapping detected', {
        externalUserId,
        mappedUserIds
      })
      throw new Error(
        `Duplicate Garmin externalUserId mapping for ${externalUserId}: ${mappedUserIds.join(', ')}`
      )
    }

    const integration = integrations[0]
    if (!integration) return null

    const dailies = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.dailies)
    const sleeps = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.sleeps)
    const hrv = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.hrv)
    const activities = [
      ...extractGarminPushList(payload, 'activities'),
      ...extractGarminPushList(payload, 'manuallyUpdatedActivities')
    ]
    const activityFiles = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.activityFiles)
    const bodyComps = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.bodyComps)
    const stress = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.stress)
    const userMetrics = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.userMetrics)
    const pulseOx = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.pulseOx)
    const respiration = extractGarminPushList(payload, ...GARMIN_PUSH_KEYS.respiration)
    const userId = integration.userId
    const settings = (integration.settings as Record<string, any> | null) || {}
    const wellnessEnabled = shouldIngestWellness(settings)
    const activitiesEnabled = shouldIngestActivities('garmin', integration.ingestWorkouts, settings)

    if (wellnessEnabled && dailies.length > 0) await this.processWellness(userId, dailies)
    if (wellnessEnabled && sleeps.length > 0) await this.processSleep(userId, sleeps)
    if (wellnessEnabled && hrv.length > 0) await this.processHRV(userId, hrv)
    if (wellnessEnabled && stress.length > 0) await this.processStressDetails(userId, stress)
    if (wellnessEnabled && bodyComps.length > 0) await this.processBodyComp(userId, bodyComps)
    if (wellnessEnabled && userMetrics.length > 0) {
      await this.processUserMetrics(userId, userMetrics)
    }
    // After the sleeps, whose oxygen reading stands for the day.
    if (wellnessEnabled && pulseOx.length > 0) await this.processPulseOx(userId, pulseOx)
    if (wellnessEnabled && respiration.length > 0) {
      await this.processRespiration(userId, respiration)
    }
    if (activitiesEnabled && (activities.length > 0 || activityFiles.length > 0)) {
      await refreshFuelingAfterImport(userId, 'GarminWebhook', async () => {
        if (activities.length > 0) {
          await this.processActivities(userId, activities, integration, pullToken)
        }
        if (activityFiles.length > 0) {
          await this.processActivityFiles(userId, activityFiles, integration, unreadable)
        }
      })
    }

    return `Processed: ${activities.length} activities, ${activityFiles.length} activity files, ${dailies.length} dailies, ${sleeps.length} sleeps, ${hrv.length} hrv`
  },

  /**
   * Garmin does not sign its events, so a deregistration is applied only when Garmin rejects the
   * stored token. Without a clear answer the connection is kept.
   */
  async processDeregistrations(records: any[]) {
    const result = {
      deleted: 0,
      ignored: 0,
      failures: [] as string[],
      unconfirmed: [] as string[]
    }

    for (const integration of await findIntegrationsOfRecords(records)) {
      try {
        result[await deleteRejectedIntegration(integration)]++
      } catch (error) {
        result.failures.push(`deregistration not confirmed: ${errorText(error)}`)
        if (integration.externalUserId) result.unconfirmed.push(integration.externalUserId)
      }
    }

    return result
  },

  /** The event is only a signal: the permissions that are stored come from Garmin. */
  async processUserPermissionChanges(records: any[]) {
    const result = { updated: 0, failures: [] as string[], unconfirmed: [] as string[] }

    for (const integration of await findIntegrationsOfRecords(records)) {
      let permissions: string[]
      try {
        permissions = await fetchGarminUserPermissions(integration)
      } catch (error) {
        result.failures.push(`permissions not confirmed: ${errorText(error)}`)
        if (integration.externalUserId) result.unconfirmed.push(integration.externalUserId)
        continue
      }

      const permissionsRemoved = permissions.length === 0
      const where = { id: integration.id }
      const { count } = await prisma.integration.updateMany({
        where,
        data: {
          scope: serializeGarminScopes(reconcileGarminScopes(integration.scope, permissions)),
          ...(permissionsRemoved
            ? { errorMessage: 'Garmin permissions were removed by the user in Garmin Connect.' }
            : {})
        }
      })
      if (!permissionsRemoved) {
        // `not` also skips rows without a message, which have nothing to clear.
        await prisma.integration.updateMany({
          where: { ...where, errorMessage: { not: GARMIN_HISTORY_NOT_SHARED_MESSAGE } },
          data: { errorMessage: null }
        })
      }

      result.updated += count
    }

    return result
  },

  /**
   * Start historical backfill for a user.
   *
   * Returns a machine-readable summary instead of throwing (CW-95): the caller decides
   * what an incomplete backfill means. `runIngestGarmin`'s InvalidPullTokenException
   * fallback below treats any outcome as best-effort, while the `garmin-backfill`
   * Trigger task fails the run on `no-integration` / `failed` so an incomplete backfill
   * can no longer be reported to the platform as a success.
   */
  async startBackfill(userId: string, range?: RecoveryRange): Promise<GarminBackfillResult> {
    const integration = await prisma.integration.findUnique({
      where: { userId_provider: { userId, provider: 'garmin' } }
    })

    if (!integration) {
      console.error(`[GarminService] Backfill skipped: no Garmin integration for user ${userId}`)
      return { status: 'no-integration', requested: [], failed: [] }
    }

    const now = Math.floor(Date.now() / 1000) - 60
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60

    // Request backfill for core + thin wellness extras (bodyComps / userMetrics).
    // Other Health types stay out of scope.
    const types: GarminBackfillType[] = range?.types ?? [
      'activities',
      'dailies',
      'sleeps',
      'hrv',
      'bodyComps',
      'userMetrics'
    ]

    const requested: GarminBackfillType[] = []
    const failed: GarminBackfillTypeFailure[] = []

    for (const type of types) {
      try {
        await requestGarminBackfill(
          integration,
          type,
          range?.startTimestamp ?? thirtyDaysAgo,
          range?.endTimestamp ?? now
        )
        requested.push(type)
        console.log(`[GarminService] Backfill requested for ${type}`)
      } catch (error) {
        failed.push({ type, error: error instanceof Error ? error.message : String(error) })
        console.error(`[GarminService] Backfill failed for ${type}:`, error)
      }
    }

    let status: GarminBackfillStatus =
      failed.length === 0 ? 'success' : requested.length === 0 ? 'failed' : 'partial'

    if (status === 'failed' && failed.every(isHistoryPermissionFailure)) {
      status = 'history-not-shared'
      await writeSyncStatus(integration.id, { errorMessage: GARMIN_HISTORY_NOT_SHARED_MESSAGE })
    } else if (requested.length > 0) {
      await prisma.integration.updateMany({
        where: { id: integration.id, errorMessage: GARMIN_HISTORY_NOT_SHARED_MESSAGE },
        data: { errorMessage: null }
      })
    }

    return { status, requested, failed }
  },

  /**
   * Process Garmin Wellness data
   */
  async processWellness(userId: string, data: any[]) {
    for (const record of data) {
      const utcDate = this.resolveWellnessDate(record, {
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      const wellnessData: any = {
        userId,
        date: utcDate,
        restingHr: record.restingHeartRateInBeatsPerMinute || null,
        recoveryScore: extractGarminBodyBatteryScore(record),
        readiness: extractGarminReadinessScore(record),
        stress:
          Number.isFinite(record.averageStressLevel) &&
          record.averageStressLevel >= 0 &&
          record.averageStressLevel <= 100
            ? normalizeStressScoreForStorage(record.averageStressLevel / 10)
            : null,
        spO2: extractGarminSpO2Percentage(record),
        respiration: record.averageRespiration || null,
        rawJson: record
      }

      await wellnessRepository.upsert(userId, utcDate, wellnessData, wellnessData, 'garmin')
    }
  },

  /**
   * Process Garmin Sleep data
   */
  async processSleep(userId: string, data: any[]) {
    for (const record of data) {
      const utcDate = this.resolveWellnessDate(record, {
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      const sleepData: any = {
        userId,
        date: utcDate,
        sleepSecs: record.durationInSeconds || null,
        // Reads prefer the hours, so they must not stay from another device.
        sleepHours: record.durationInSeconds
          ? Math.round((record.durationInSeconds / 3600) * 10) / 10
          : null,
        sleepScore: record.overallSleepScore?.value || null,
        spO2: extractGarminSpO2Percentage(record),
        sleepDeepSecs: record.deepSleepDurationInSeconds ?? null,
        sleepRemSecs: record.remSleepInSeconds ?? null,
        sleepLightSecs: record.lightSleepDurationInSeconds ?? null,
        rawJson: record
      }

      await wellnessRepository.upsert(userId, utcDate, sleepData, sleepData, 'garmin')
    }
  },

  /**
   * Process Garmin HRV data
   */
  async processHRV(userId: string, data: any[]) {
    for (const record of data) {
      const utcDate = this.resolveWellnessDate(record, {
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      const hrvData: any = {
        userId,
        date: utcDate,
        hrv: record.lastNightAvg || null,
        rawJson: record
      }

      await wellnessRepository.upsert(userId, utcDate, hrvData, hrvData, 'garmin')
    }
  },

  /**
   * Process Garmin Stress Details push records.
   *
   * These carry the `timeOffsetBodyBatteryValues` time series (and, in the future, stress
   * level samples) that Dailies alone cannot provide an absolute Body Battery reading from.
   * Previously these records were counted toward `hasSummaryData` but never persisted -
   * recognized recovery-bearing summaries were silently discarded (CW-96). Only recoveryScore
   * is written here; the wellnessRepository upsert only overwrites non-null fields, so this
   * merges into whatever Dailies/Sleep/HRV already wrote for the same day without clobbering it.
   */
  async processStressDetails(userId: string, data: any[]) {
    for (const record of data) {
      const utcDate = this.resolveWellnessDate(record, {
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      const recoveryScore = extractGarminBodyBatteryScore(record)
      if (recoveryScore === null) continue

      const stressDetailsData: any = {
        userId,
        date: utcDate,
        recoveryScore,
        rawJson: record
      }

      await wellnessRepository.upsert(
        userId,
        utcDate,
        stressDetailsData,
        stressDetailsData,
        'garmin'
      )
    }
  },

  async processPulseOx(userId: string, data: any[]) {
    await this.processDaySamples(userId, data, {
      field: 'spO2',
      rawKey: 'garminSpO2',
      samplesKey: 'timeOffsetSpo2Values',
      averageKey: 'averagePulseOx',
      hasSummaryValue: (raw) => extractGarminSpO2Percentage(raw) !== null
    })
  },

  async processRespiration(userId: string, data: any[]) {
    await this.processDaySamples(userId, data, {
      field: 'respiration',
      rawKey: 'garminRespiration',
      samplesKey: 'timeOffsetEpochToBreaths',
      averageKey: 'averageRespiration',
      hasSummaryValue: (raw) => raw?.averageRespiration != null
    })
  },

  /**
   * Garmin splits a day into several of these summaries, so each one's total is kept and the day
   * gets the average of all of them. A value of a daily or sleep summary is left as it is.
   */
  async processDaySamples(
    userId: string,
    data: any[],
    metric: {
      field: 'spO2' | 'respiration'
      rawKey: string
      samplesKey: string
      averageKey: string
      hasSummaryValue: (raw: Record<string, unknown> | null) => boolean
    }
  ) {
    // One delivery holds many parts of a day. Written one by one, they would keep every other
    // import of that day from saving.
    const days = new Map<number, { utcDate: Date; parts: DaySampleParts }>()
    for (const record of data) {
      // A spot check is not the day's average.
      if (record.onDemand === true) continue
      const utcDate = this.resolveWellnessDate(record, {
        dateFields: ['calendarDate'],
        timestampField: 'startTimeInSeconds',
        offsetField: 'startTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      // Garmin marks an unreadable sample with zero or a negative number.
      const isReading = (value: unknown): value is number =>
        typeof value === 'number' && value > 0 && value <= 100
      let values = Object.values(record[metric.samplesKey] ?? {}).filter(isReading)
      if (values.length === 0) values = [record[metric.averageKey]].filter(isReading)
      if (values.length === 0) continue

      const day = days.get(utcDate.getTime()) ?? { utcDate, parts: {} }
      day.parts[String(record.startTimeInSeconds ?? record.summaryId)] = {
        sum: values.reduce((sum, value) => sum + value, 0),
        count: values.length
      }
      days.set(utcDate.getTime(), day)
    }

    for (const { utcDate, parts: received } of days.values()) {
      const build = (existing: Wellness | null) => {
        const raw = existing?.rawJson as Record<string, any> | null | undefined
        const parts: DaySampleParts = { ...raw?.[metric.rawKey], ...received }
        const totals = Object.values(parts).reduce((a, b) => ({
          sum: a.sum + b.sum,
          count: a.count + b.count
        }))

        const sampleData: any = {
          userId,
          date: utcDate,
          rawJson: { [metric.rawKey]: parts }
        }
        if (!metric.hasSummaryValue(raw ?? null)) {
          // Garmin measures oxygen in whole percents. A tenth would move with every part of the day,
          // and each move drops the stored analysis.
          const precision = metric.field === 'spO2' ? 1 : 10
          sampleData[metric.field] = Math.round((totals.sum / totals.count) * precision) / precision
        }

        return sampleData
      }

      const stored = await wellnessRepository.getByDate(userId, utcDate)
      const sampleData = build(stored)
      await wellnessRepository.upsert(userId, utcDate, sampleData, sampleData, 'garmin', {
        initialRecord: stored,
        rebuild: build
      })
    }
  },

  /**
   * Process Garmin Body Composition (Weight)
   */
  async processBodyComp(userId: string, data: any[]) {
    const takenAt = (record: any): number => record.measurementTimeInSeconds ?? 0
    for (const record of [...data].sort((a, b) => takenAt(a) - takenAt(b))) {
      const utcDate = this.resolveWellnessDate(record, {
        timestampField: 'measurementTimeInSeconds',
        offsetField: 'measurementTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      // An earlier weigh-in can arrive after a later one of the same day.
      const build = (existing: Wellness | null) => {
        const raw = existing?.rawJson as any
        // A day stored without these times still holds that of its last weigh-in.
        const measuredAt: { weight?: number; bodyFat?: number } = {
          ...(raw?.garminBodyComp ?? {
            ...(raw?.weightInGrams ? { weight: takenAt(raw) } : {}),
            ...(raw?.bodyFatInPercent ? { bodyFat: takenAt(raw) } : {})
          })
        }
        const newer = (metric: 'weight' | 'bodyFat', value: number | null) => {
          if (value === null || (measuredAt[metric] ?? 0) > takenAt(record)) return null
          measuredAt[metric] = takenAt(record)
          return value
        }
        const weight = newer('weight', record.weightInGrams ? record.weightInGrams / 1000 : null)
        const bodyFat = newer('bodyFat', record.bodyFatInPercent || null)
        const hasReading = record.weightInGrams || record.bodyFatInPercent
        if (hasReading && weight === null && bodyFat === null) return null

        return {
          userId,
          date: utcDate,
          weight,
          bodyFat,
          rawJson: { ...record, garminBodyComp: measuredAt }
        }
      }

      const stored = await wellnessRepository.getByDate(userId, utcDate)
      const weightData: any = build(stored)
      if (!weightData) continue

      const { record: savedRecord } = await wellnessRepository.upsert(
        userId,
        utcDate,
        weightData,
        weightData,
        'garmin',
        { initialRecord: stored, rebuild: build }
      )
      // Deliveries take turns here, so that Measurements also ends up with the last weigh-in.
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        const day = await tx.wellness.findUnique({ where: { id: savedRecord.id } })
        const measuredAt = (day?.rawJson as any)?.garminBodyComp
        const isLast = (metric: 'weight' | 'bodyFat') => measuredAt?.[metric] === takenAt(record)
        await bodyMeasurementService.recordWellnessMetrics(
          userId,
          {
            id: savedRecord.id,
            date: savedRecord.date,
            weight: isLast('weight') && record.weightInGrams ? record.weightInGrams / 1000 : null,
            bodyFat: isLast('bodyFat') ? record.bodyFatInPercent || null : null,
            rawJson: record,
            stored: day ?? savedRecord
          },
          'garmin',
          [],
          tx
        )
      }, USER_LOCK_TRANSACTION)
    }
  },

  /**
   * Process Garmin User Metrics (VO2 Max, etc.)
   */
  async processUserMetrics(userId: string, data: any[]) {
    for (const record of data) {
      const utcDate = this.resolveWellnessDate(record, {
        dateFields: ['calendarDate'],
        timestampField: 'measurementTimeInSeconds',
        offsetField: 'measurementTimeOffsetInSeconds'
      })
      if (!utcDate) continue

      const metricsData: any = {
        userId,
        date: utcDate,
        vo2max: record.vo2Max || record.vo2MaxCycling || null,
        rawJson: record
      }

      await wellnessRepository.upsert(userId, utcDate, metricsData, metricsData, 'garmin')
    }
  },

  /**
   * Process Garmin Activities
   */
  async processActivities(
    userId: string,
    data: any[],
    integration: any,
    pullToken?: string | null
  ) {
    const storedIds: string[] = []
    for (const record of data) {
      const startDate = new Date(record.startTimeInSeconds * 1000)
      const externalId = record.summaryId
        ? String(record.summaryId)
        : String(record.activityId || '')

      if (!externalId) {
        console.warn('[GarminService] Skipping activity without summaryId/activityId', {
          userId,
          recordFields: Object.keys(record)
        })
        continue
      }

      const durationSec =
        garminDurationSec(record) ??
        (
          await prisma.workout.findUnique({
            where: { userId_source_externalId: { userId, source: 'garmin', externalId } },
            select: { durationSec: true }
          })
        )?.durationSec
      if (durationSec === undefined) {
        // Garmin sends it again once the athlete fills in more.
        console.warn('[GarminService] Skipping activity without a duration', {
          externalId,
          manual: record.manual === true
        })
        continue
      }

      const activityType = normalizeGarminActivityType(record.activityType)
      const cadence = extractGarminActivityCadence(record, activityType)

      const workoutData: any = {
        userId,
        externalId,
        source: 'garmin',
        date: startDate,
        title: record.activityName || `Garmin ${record.activityType}`,
        type: activityType,
        durationSec,
        elapsedTimeSec: durationSec || null,
        distanceMeters: record.distanceInMeters || null,
        elevationGain: record.totalElevationGainInMeters
          ? Math.round(record.totalElevationGainInMeters)
          : null,
        averageCadence: cadence.average !== null ? Math.round(cadence.average) : null,
        maxCadence: cadence.max !== null ? Math.round(cadence.max) : null,
        averageSpeed: record.averageSpeedInMetersPerSecond || null,
        averageHr: record.averageHeartRateInBeatsPerMinute || null,
        maxHr: record.maxHeartRateInBeatsPerMinute || null,
        calories: record.activeKilocalories ? Math.round(record.activeKilocalories) : null,
        kilojoules: null, // Garmin sends the energy burned, not the mechanical work
        deviceName: normalizeDeviceName(record.deviceName),
        isPrivate: null,
        commute: null,
        rawJson: record
      }

      const earlier = isMultisportSummary(record)
        ? await prisma.workout.findFirst({
            where: { userId, source: 'garmin', externalId },
            select: { rawJson: true }
          })
        : null
      const wasMultisport = !earlier || isMultisportSummary(earlier.rawJson)

      const upserted = await workoutRepository.upsert(
        userId,
        'garmin',
        externalId,
        workoutData,
        workoutData
      )

      if (earlier) {
        try {
          // A part that still holds several sessions is one whose earlier split failed.
          if (
            !wasMultisport ||
            (record.parentSummaryId && (await this.holdsSeveralSessions(upserted.record.id)))
          ) {
            await this.reingestMultisportFile(userId, upserted.record.id, externalId)
          }
        } catch (e) {
          console.error(`[GarminService] Failed to split the stored file of ${externalId}`, e)
        }
      }

      if (upserted.record) storedIds.push(upserted.record.id)

      // Try to fetch streams (FIT file) if not already present
      if (upserted.record) {
        const existingStream = await workoutStreamRepository.existsByWorkoutId(upserted.record.id)
        const existingFitFile = await prisma.fitFile.findUnique({
          where: { workoutId: upserted.record.id },
          select: { id: true }
        })

        if (!existingStream || !existingFitFile) {
          // Direct /activityFile REST endpoint requires a valid download token parameter.
          // Only attempt direct REST pull if pullToken is present; summary push notifications usually do not include it.
          if (pullToken) {
            try {
              const buffer = await fetchGarminActivityFile(integration, externalId, pullToken)
              await this.ingestFitArtifactsForWorkout(
                userId,
                upserted.record.id,
                externalId,
                buffer
              )
            } catch (e) {
              if (isGarminDownloadTokenError(e)) {
                await this.handleExpiredActivityFileDownloadToken({
                  workoutId: upserted.record.id,
                  externalId,
                  integration,
                  startTimeInSeconds:
                    typeof record.startTimeInSeconds === 'number'
                      ? record.startTimeInSeconds
                      : null,
                  error: e
                })
              } else {
                console.error(`[GarminService] Failed to ingest streams for ${externalId}`, e)
              }
            }
          }
        }
      }
    }

    if (data.some(isMultisportSummary)) await this.splitWholeFiles(userId)
    for (const id of storedIds) await this.updateTrainingLoad(userId, id)
    if (data.length > 0) {
      await triggerWorkoutDeduplicationIfEnabled(userId)
    }
  },

  async processActivityFiles(
    userId: string,
    data: any[],
    integration: any,
    unreadable?: Set<unknown>
  ) {
    const failures: unknown[] = []
    const recordFailure = (error: unknown) => {
      const status = (error as { statusCode?: number })?.statusCode
      if (status && status >= 400 && status < 500 && ![408, 425, 429].includes(status)) return
      failures.push(error)
    }
    let hasMultisportFile = false
    for (const record of data) {
      const callbackUrl =
        typeof record?.callbackURL === 'string' && record.callbackURL.trim()
          ? record.callbackURL.trim()
          : null

      if (!callbackUrl) continue

      const candidateExternalIds = this.getActivityFileExternalIds(record)
      if (candidateExternalIds.length === 0) continue

      let workout = await prisma.workout.findFirst({
        where: {
          userId,
          source: 'garmin',
          externalId: { in: candidateExternalIds }
        },
        orderBy: { date: 'desc' }
      })

      if (!workout) {
        // Out-of-order activityFiles push: callbackUrl has a time-sensitive download token.
        // Download and parse FIT file immediately before token expires, creating the workout record.
        try {
          const buffer = await fetchGarminActivityFileByCallbackUrl(integration, callbackUrl)
          const primaryExternalId =
            this.getPrimaryActivityFileExternalId(record) || candidateExternalIds[0] || 'unknown'
          const fitData = await parseDownloadedFit(buffer)

          // The summary may have been stored during the download. It knows more than the file.
          workout = await prisma.workout.findFirst({
            where: { userId, source: 'garmin', externalId: { in: candidateExternalIds } },
            orderBy: { date: 'desc' }
          })
          if (workout) {
            await this.ingestFitArtifactsForWorkout(
              userId,
              workout.id,
              workout.externalId,
              buffer,
              fitData
            )
            hasMultisportFile ||= isMultisportSummary(workout.rawJson)
            continue
          }

          let session = fitData.sessions[0]
          if (!session && fitData.records && fitData.records.length > 0) {
            session = reconstructSessionFromRecords(fitData.records)
          }

          const filename = `garmin_${primaryExternalId}.fit`
          const workoutData = session
            ? normalizeFitSession(session, userId, filename, undefined)
            : {
                userId,
                externalId: primaryExternalId,
                source: 'garmin',
                date: new Date(),
                title: 'Garmin Activity',
                type: 'OTHER',
                durationSec: 0
              }
          // A FIT file that arrives first can report strides. Match the Garmin summary units.
          if ('averageCadence' in workoutData && workoutCadenceScale(workoutData) === 2) {
            if (workoutData.averageCadence) workoutData.averageCadence *= 2
            if (workoutData.maxCadence) workoutData.maxCadence *= 2
          }
          workoutData.source = 'garmin'
          workoutData.externalId = primaryExternalId

          const { record: createdWorkout } = await workoutRepository.upsert(
            userId,
            'garmin',
            primaryExternalId,
            workoutData,
            workoutData
          )
          workout = createdWorkout

          // Reuse the already-parsed FIT data to avoid a second full parse in memory.
          await this.ingestFitArtifactsForWorkout(
            userId,
            workout.id,
            primaryExternalId,
            buffer,
            fitData
          )
          console.log(
            `[GarminService] Created workout and ingested FIT file from out-of-order activityFiles push for ${primaryExternalId}`
          )
        } catch (e) {
          if (e instanceof UnreadableGarminFile) {
            unreadable?.add(record)
            console.warn(
              '[GarminService] Skipping unreadable FIT file',
              candidateExternalIds,
              e.cause
            )
          } else if (isGarminDownloadTokenError(e)) {
            await this.handleExpiredActivityFileDownloadToken({
              workoutId: null,
              externalId: candidateExternalIds[0] || 'unknown',
              integration,
              startTimeInSeconds:
                typeof record?.startTimeInSeconds === 'number' ? record.startTimeInSeconds : null,
              error: e
            }).catch(recordFailure)
          } else {
            recordFailure(e)
            console.error(
              `[GarminService] Failed to ingest early activity file for candidate externalIds ${candidateExternalIds.join(', ')}`,
              e
            )
          }
        }
        continue
      }

      const existingFitFile = await prisma.fitFile.findUnique({
        where: { workoutId: workout.id },
        select: { id: true }
      })
      const existingStream = await workoutStreamRepository.existsByWorkoutId(workout.id)

      if (existingFitFile && existingStream) continue

      try {
        const buffer = await fetchGarminActivityFileByCallbackUrl(integration, callbackUrl)
        await this.ingestFitArtifactsForWorkout(userId, workout.id, workout.externalId, buffer)
        hasMultisportFile ||= isMultisportSummary(workout.rawJson)
      } catch (e) {
        if (e instanceof UnreadableGarminFile) {
          unreadable?.add(record)
          console.warn(
            '[GarminService] Skipping unreadable FIT file',
            candidateExternalIds,
            e.cause
          )
        } else if (isGarminDownloadTokenError(e)) {
          await this.handleExpiredActivityFileDownloadToken({
            workoutId: workout.id,
            externalId: workout.externalId,
            integration,
            startTimeInSeconds:
              typeof record?.startTimeInSeconds === 'number'
                ? record.startTimeInSeconds
                : workout.date
                  ? Math.floor(new Date(workout.date).getTime() / 1000)
                  : null,
            error: e
          }).catch(recordFailure)
        } else {
          recordFailure(e)
          console.error(
            `[GarminService] Failed to ingest activity file for workout ${workout.id} (${workout.externalId})`,
            e
          )
        }
      }
    }

    if (hasMultisportFile) {
      // Not left to deduplication, which is not started again while it runs.
      await this.splitWholeFiles(userId)
      await triggerWorkoutDeduplicationIfEnabled(userId)
    }
    if (failures.length)
      throw new AggregateError(
        failures,
        `Failed to ingest ${failures.length} Garmin activity files`
      )
  },

  getPrimaryActivityFileExternalId(record: any): string | null {
    if (typeof record?.summaryId === 'string' && record.summaryId.trim()) {
      const summaryId = record.summaryId.trim()
      return summaryId.endsWith('-file') ? summaryId.slice(0, -5) : summaryId
    }

    if (record?.activityId !== undefined && record?.activityId !== null) {
      return String(record.activityId)
    }

    return null
  },

  getActivityFileExternalIds(record: any): string[] {
    const ids = new Set<string>()

    if (record?.activityId !== undefined && record?.activityId !== null) {
      ids.add(String(record.activityId))
    }

    if (typeof record?.summaryId === 'string' && record.summaryId.trim()) {
      const summaryId = record.summaryId.trim()
      ids.add(summaryId)
      if (summaryId.endsWith('-file')) ids.add(summaryId.slice(0, -5))
    }

    return [...ids]
  },

  resolveWellnessDate(
    record: Record<string, any>,
    options: {
      dateFields?: string[]
      timestampField?: string
      offsetField?: string
    } = {}
  ): Date | null {
    const dateFields = options.dateFields ?? ['calendarDate', 'date']

    for (const field of dateFields) {
      const value = record?.[field]
      if (typeof value === 'string' && value.trim()) {
        const parsed = parseCalendarDate(value.trim())
        if (parsed) return parsed
      }
    }

    const timestampValue = options.timestampField ? record?.[options.timestampField] : undefined
    if (typeof timestampValue === 'number' && Number.isFinite(timestampValue)) {
      const offsetValue = options.offsetField ? record?.[options.offsetField] : undefined
      return normalizeUtcDateFromTimestamp(
        timestampValue,
        typeof offsetValue === 'number' ? offsetValue : null
      )
    }

    return null
  },

  /**
   * Garmin sends a triathlon as one activity plus one per sport. When the file of such a part holds
   * all sessions, only the one that starts with the workout belongs to it. Without a match nothing
   * does, because the values of another sport would be wrong. Null for every other file.
   */
  async selectMultisportPart(workoutId: string, fitData: FitData) {
    if ((fitData.sessions?.length ?? 0) < 2) return null

    const workout = await prisma.workout.findUnique({
      where: { id: workoutId },
      select: { date: true, rawJson: true }
    })
    const summary = workout?.rawJson as Record<string, any> | null | undefined
    if (!workout || !isMultisportSummary(summary)) return null
    // The first session of a whole triathlon says nothing about the rest.
    if (!summary?.parentSummaryId) return { data: fitData, session: null }

    return this.selectSession(fitData, workout.date)
  },

  /** The session that starts with the workout, or an empty selection if there is none. */
  selectSession(fitData: FitData, date: Date): { data: FitData; session: any } {
    const nothing = {
      data: { ...fitData, sessions: [], laps: [], events: [], records: [] },
      session: null
    }
    // With a single session the file doesn't tell the sports apart.
    if ((fitData.sessions?.length ?? 0) < 2) return nothing

    const gapOf = (session: any) =>
      Math.abs(new Date(session.start_time).getTime() - date.getTime())
    const closest = fitData.sessions.reduce((a: any, b: any) => (gapOf(b) < gapOf(a) ? b : a))
    if (!(gapOf(closest) <= 60_000)) return nothing

    const part = splitFitSessions(fitData).find(({ session }) => session === closest)
    return part ? { data: part.fitData, session: part.session } : nothing
  },

  /**
   * Garmin sends the file of a triathlon with the whole only. Give each part that has no streams
   * its own session of that file, so that nothing is lost when the whole gets hidden.
   */
  async splitWholeFiles(userId: string): Promise<void> {
    const parts = await prisma.workout.findMany({
      where: {
        userId,
        source: 'garmin',
        rawJson: { path: ['parentSummaryId'], not: Prisma.AnyNull }
      },
      select: { id: true, externalId: true, date: true, rawJson: true }
    })
    if (parts.length === 0) return

    // A part that was split before has metadata, even if no session belonged to it.
    const metas = await workoutStreamRepository.findExtrasMetaByWorkoutIds(parts.map((p) => p.id))
    const openParts = new Map<string, typeof parts>()
    for (const part of parts) {
      if (metas.has(part.id) || (await workoutStreamRepository.existsByWorkoutId(part.id))) continue
      const parentId = String((part.rawJson as Record<string, any>).parentSummaryId)
      openParts.set(parentId, [...(openParts.get(parentId) ?? []), part])
    }
    if (openParts.size === 0) return

    const files = await prisma.fitFile.findMany({
      where: {
        workout: { userId, source: 'garmin', externalId: { in: [...openParts.keys()] } }
      },
      select: { id: true, workout: { select: { externalId: true } } }
    })
    // One at a time, because the files are large.
    for (const { id, workout } of files) {
      try {
        const file = await prisma.fitFile.findUnique({ where: { id }, select: { fileData: true } })
        if (!file || !workout) continue
        const fitData = await parseFitFile(Buffer.from(file.fileData))
        try {
          for (const part of openParts.get(workout.externalId) ?? []) {
            try {
              await this.storeFitData(
                userId,
                part.id,
                part.externalId,
                fitData,
                this.selectSession(fitData, part.date)
              )
            } catch (e) {
              console.error(`[GarminService] Failed to store the session of part ${part.id}`, e)
            }
          }
        } finally {
          releaseFitData(fitData)
        }
      } catch (e) {
        console.error(`[GarminService] Failed to split the multisport file ${id}`, e)
      }
    }
  },

  /**
   * A file that arrived before the summary was stored as if it were one activity. Now that Garmin
   * says what the workout is, store the file again and undo links that were based on the old values.
   */
  async reingestMultisportFile(userId: string, workoutId: string, externalId: string) {
    const file = await prisma.fitFile.findUnique({
      where: { workoutId },
      select: { fileData: true }
    })
    if (!file) return

    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const workout = await tx.workout.update({
        where: { id: workoutId },
        data: { isDuplicate: false, duplicateOf: null },
        select: { plannedWorkoutId: true }
      })
      await completeLinkedPlan(tx, workout.plannedWorkoutId)
    }, USER_LOCK_TRANSACTION)
    await this.ingestFitArtifactsForWorkout(
      userId,
      workoutId,
      externalId,
      Buffer.from(file.fileData),
      undefined,
      true
    )
  },

  async holdsSeveralSessions(workoutId: string): Promise<boolean> {
    const metas = await workoutStreamRepository.findExtrasMetaByWorkoutIds([workoutId])
    const meta = metas.get(workoutId) as { counts?: { sessions?: number } } | undefined
    return (meta?.counts?.sessions ?? 0) > 1
  },

  async ingestFitArtifactsForWorkout(
    userId: string,
    workoutId: string,
    externalId: string,
    buffer: Buffer,
    preParsed?: FitData,
    replacesOtherSession = false
  ) {
    const fitData = preParsed ?? (await parseDownloadedFit(buffer))
    const hash = crypto.createHash('sha256').update(buffer).digest('hex')

    await prisma.fitFile.upsert({
      where: { workoutId },
      create: {
        userId,
        workoutId,
        filename: `garmin_${externalId}.fit`,
        fileData: buffer as any,
        hash
      },
      update: {
        filename: `garmin_${externalId}.fit`,
        fileData: buffer as any,
        hash
      }
    })

    try {
      await this.storeFitData(
        userId,
        workoutId,
        externalId,
        fitData,
        await this.selectMultisportPart(workoutId, fitData),
        replacesOtherSession
      )
    } finally {
      releaseFitData(fitData)
    }

    await this.clearActivityFileIngestionStatus(workoutId)
  },

  /** Stores the streams and power of a parsed file, or of the selected session of it. */
  async storeFitData(
    userId: string,
    workoutId: string,
    externalId: string,
    fitData: FitData,
    multisport: { data: FitData; session: any } | null,
    replacesOtherSession = false
  ) {
    const data = multisport?.data ?? fitData
    const streams = extractFitStreams(data.records)
    const extrasMeta = extractFitExtrasMeta(data)
    const fitDeviceName = inferDeviceNameFromFitData(fitData)

    // Activity summaries carry no power, so take it from the FIT session when it has any.
    const session = multisport
      ? multisport.session
      : (data.sessions?.[0] ?? reconstructSessionFromRecords(data.records))
    const fitMetrics = session
      ? normalizeFitSession(session, userId, `garmin_${externalId}.fit`)
      : null

    const workoutUpdate = {
      // The file came before the summary, so these may be of another session.
      ...(replacesOtherSession &&
        multisport && {
          averageWatts: null,
          maxWatts: null,
          normalizedPower: null,
          intensity: null,
          tss: fitMetrics?.tss ?? null,
          hrLoad: null
        }),
      ...(fitDeviceName && { deviceName: fitDeviceName }),
      ...(fitMetrics?.averageWatts && { averageWatts: fitMetrics.averageWatts }),
      ...(fitMetrics?.maxWatts && { maxWatts: fitMetrics.maxWatts }),
      ...(fitMetrics?.normalizedPower && { normalizedPower: fitMetrics.normalizedPower }),
      ...(fitMetrics?.avgTemp != null && { avgTemp: fitMetrics.avgTemp })
    }
    if (Object.keys(workoutUpdate).length > 0) {
      await workoutRepository.updateFromImport(workoutId, () => workoutUpdate)
    }

    await workoutStreamRepository.upsert(workoutId, {
      ...streams,
      extrasMeta,
      ...(replacesOtherSession && { powerZoneTimes: Prisma.DbNull })
    })
    await this.updateTrainingLoad(userId, workoutId, fitMetrics?.tss)
  },

  /**
   * Garmin sends no training load, so calculate it. The summary only allows an estimate, which the
   * streams of the file replace. Any other value, such as one from another provider, stays.
   */
  async updateTrainingLoad(userId: string, workoutId: string, deviceTss?: number | null) {
    try {
      const workout = await prisma.workout.findUnique({
        where: { id: workoutId },
        select: { tss: true, tssEstimate: true, manuallyEditedFields: true }
      })
      if (!workout) return

      const isEstimate = isEstimatedTSS(workout)
      if (!hasEditedTss(workout) && (!workout.tss || isEstimate)) {
        if (deviceTss && deviceTss > 0) {
          // Unless the athlete has entered a load meanwhile
          await prisma.workout.updateMany({
            where: {
              id: workoutId,
              tss: workout.tss,
              NOT: { manuallyEditedFields: { has: 'tss' } }
            },
            data: { tss: deviceTss }
          })
        } else {
          // Forced for an estimate, so that a corrected summary updates it too.
          await normalizeTSS(workoutId, userId, isEstimate)
        }
      }
      await calculateWorkoutStress(workoutId, userId)
    } catch (e) {
      console.error(`[GarminService] Failed to update the training load of ${workoutId}`, e)
    }
  },

  /**
   * Persist expired/retryable FIT download state on the workout without failing the job batch.
   * Tokens in Garmin activityFiles callbacks are short-lived; request a narrow activities
   * backfill so Garmin can re-push a fresh callbackURL.
   */
  async handleExpiredActivityFileDownloadToken(params: {
    workoutId: string | null
    externalId: string
    integration: any
    startTimeInSeconds?: number | null
    error: unknown
  }) {
    const message =
      params.error instanceof Error ? params.error.message : String(params.error || 'unknown')

    console.warn(
      `[GarminService] Activity FIT download token expired for ${params.externalId}; marking retryable and requesting activities backfill`,
      { workoutId: params.workoutId, message }
    )

    if (params.workoutId) {
      try {
        await this.markActivityFileIngestionExpired(params.workoutId, {
          externalId: params.externalId,
          reason: message
        })
      } catch (markError) {
        console.warn(
          `[GarminService] Failed to mark file ingestion expired for workout ${params.workoutId}`,
          markError
        )
      }
    }

    try {
      await this.requestActivityFileBackfill(params.integration, params.startTimeInSeconds)
    } catch (backfillError) {
      console.warn(
        `[GarminService] Failed to request activities backfill after download token expiry for ${params.externalId}`,
        backfillError
      )
      throw backfillError
    }
  },

  async markActivityFileIngestionExpired(
    workoutId: string,
    details: { externalId: string; reason: string }
  ) {
    const workout = await prisma.workout.findUnique({
      where: { id: workoutId },
      select: { rawJson: true }
    })

    const existing =
      workout?.rawJson && typeof workout.rawJson === 'object' && !Array.isArray(workout.rawJson)
        ? ({ ...(workout.rawJson as Record<string, unknown>) } as Record<string, unknown>)
        : {}

    await prisma.workout.update({
      where: { id: workoutId },
      data: {
        rawJson: {
          ...existing,
          garminFileIngestion: {
            status: 'download_token_expired',
            retryable: true,
            externalId: details.externalId,
            reason: details.reason,
            updatedAt: new Date().toISOString()
          }
        }
      }
    })
  },

  async clearActivityFileIngestionStatus(workoutId: string) {
    try {
      const workout = await prisma.workout.findUnique({
        where: { id: workoutId },
        select: { rawJson: true }
      })

      if (
        !workout?.rawJson ||
        typeof workout.rawJson !== 'object' ||
        Array.isArray(workout.rawJson)
      ) {
        return
      }

      const existing = { ...(workout.rawJson as Record<string, unknown>) }
      if (!('garminFileIngestion' in existing)) return

      delete existing.garminFileIngestion
      await prisma.workout.update({
        where: { id: workoutId },
        data: { rawJson: toPrismaInputJsonValue(existing) }
      })
    } catch (error) {
      console.warn(
        `[GarminService] Failed to clear garminFileIngestion status for workout ${workoutId}`,
        error
      )
    }
  },

  async requestActivityFileBackfill(
    integration: any,
    startTimeInSeconds?: number | null
  ): Promise<void> {
    const now = Math.floor(Date.now() / 1000) - 60
    const anchor =
      typeof startTimeInSeconds === 'number' && Number.isFinite(startTimeInSeconds)
        ? Math.floor(startTimeInSeconds)
        : now - 24 * 60 * 60

    // Narrow window around the activity so Garmin re-pushes activities + activityFiles.
    const startTimestamp = Math.max(0, anchor - 60 * 60)
    const endTimestamp = Math.min(now, Math.max(startTimestamp + 60, anchor + 24 * 60 * 60))

    await requestGarminBackfill(integration, 'activities', startTimestamp, endTimestamp)
  },

  extractPullToken(
    payload: any,
    context?: { query?: Record<string, any> | null; headers?: Record<string, any> | null }
  ): string | null {
    const queryToken = context?.query?.token
    if (typeof queryToken === 'string' && queryToken.trim()) return queryToken.trim()
    if (Array.isArray(queryToken)) {
      const candidate = queryToken.find((value) => typeof value === 'string' && value.trim())
      if (candidate) return candidate.trim()
    }

    const payloadToken = payload?.token
    if (typeof payloadToken === 'string' && payloadToken.trim()) return payloadToken.trim()

    const headerToken =
      context?.headers?.['x-garmin-pull-token'] || context?.headers?.['X-Garmin-Pull-Token']
    if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim()
    if (Array.isArray(headerToken)) {
      const candidate = headerToken.find((value) => typeof value === 'string' && value.trim())
      if (candidate) return candidate.trim()
    }

    return null
  },

  async runIngestGarmin(payload: {
    userId: string
    startDate?: string
    endDate?: string
    startTimestamp?: number
    endTimestamp?: number
    manualSync?: boolean
    retryRanges?: RecoveryRange[]
    hadSuccess?: boolean
    hadRefusal?: boolean
    /** What earlier attempts of this run have saved. */
    savedCounts?: Record<GarminBackfillType, number>
  }) {
    const { userId } = payload
    const disconnected = {
      success: false,
      backfillTriggered: false,
      counts: { dailies: 0, sleeps: 0, hrv: 0, bodyComps: 0, userMetrics: 0, activities: 0 }
    }

    let integration = await prisma.integration.findUnique({
      where: { userId_provider: { userId, provider: 'garmin' } }
    })

    if (!integration) {
      return disconnected
    }

    integration = await refreshGarminIntegrationPermissions(integration)

    const now = Math.floor(Date.now() / 1000)
    let startTimestamp = payload.startTimestamp
    let endTimestamp = payload.endTimestamp

    if (!startTimestamp && payload.startDate) {
      startTimestamp = Math.floor(new Date(payload.startDate).getTime() / 1000)
    }
    if (!endTimestamp && payload.endDate) {
      endTimestamp = Math.floor(new Date(payload.endDate).getTime() / 1000)
    }

    if (!startTimestamp) {
      endTimestamp = endTimestamp || now - 60
      startTimestamp = endTimestamp - 86400
    }
    if (!endTimestamp) {
      endTimestamp = now - 60
    }

    if (endTimestamp > now - 60) {
      endTimestamp = now - 60
    }

    const timeSlices = buildGarminTimeSlices(startTimestamp!, endTimestamp)

    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) return disconnected

    try {
      const settings = (integration.settings as Record<string, any> | null) || {}
      const wellnessEnabled = shouldIngestWellness(settings)
      const workoutsEnabled = shouldIngestActivities('garmin', integration.ingestWorkouts, settings)

      const dailies: Awaited<ReturnType<typeof fetchGarminDailies>> = []
      const sleeps: Awaited<ReturnType<typeof fetchGarminSleeps>> = []
      const hrv: Awaited<ReturnType<typeof fetchGarminHRV>> = []
      const bodyComps: Awaited<ReturnType<typeof fetchGarminBodyComps>> = []
      const userMetrics: Awaited<ReturnType<typeof fetchGarminUserMetrics>> = []
      const activities: Awaited<ReturnType<typeof fetchGarminActivities>> = []
      const retryRanges: RecoveryRange[] = []
      const failures: string[] = []
      let backfillTriggered = false
      let historyNotShared = false
      let hadSuccess = payload.hadSuccess ?? false
      let hadRefusal = payload.hadRefusal ?? false
      let unauthorized = false

      const enabled: GarminBackfillType[] = []
      if (wellnessEnabled) enabled.push('dailies', 'sleeps', 'hrv', 'bodyComps', 'userMetrics')
      if (workoutsEnabled) enabled.push('activities')

      for (const slice of payload.retryRanges ??
        timeSlices.map((range) => ({ ...range, types: enabled }))) {
        const { startTimestamp: from, endTimestamp: to } = slice
        const collect = async <T>(items: T[], request: Promise<T[]>) => {
          items.push(...(await request))
        }
        const pulls = {
          dailies: () => collect(dailies, fetchGarminDailies(integration, from, to)),
          sleeps: () => collect(sleeps, fetchGarminSleeps(integration, from, to)),
          hrv: () => collect(hrv, fetchGarminHRV(integration, from, to)),
          bodyComps: () => collect(bodyComps, fetchGarminBodyComps(integration, from, to)),
          userMetrics: () => collect(userMetrics, fetchGarminUserMetrics(integration, from, to)),
          activities: () => collect(activities, fetchGarminActivities(integration, from, to))
        }
        const types = slice.types.filter((type) => enabled.includes(type))
        const results = await Promise.allSettled(types.map((type) => pulls[type]()))
        const restricted: GarminBackfillType[] = []
        const failed: GarminBackfillType[] = []
        const fail = (type: GarminBackfillType, error: unknown) => {
          const status = garminStatus(error)
          if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
            hadRefusal = true
            unauthorized ||= status === 401
          } else {
            failed.push(type)
          }
          failures.push(`${type} [${from}, ${to}]: ${errorText(error)}`)
        }
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            hadSuccess = true
            return
          }
          const type = types[index]!
          if (
            garminStatus(result.reason) !== 401 &&
            errorText(result.reason).includes('InvalidPullTokenException')
          )
            restricted.push(type)
          else fail(type, result.reason)
        })
        if (restricted.length) {
          const backfill = await this.startBackfill(userId, { ...slice, types: restricted })
          historyNotShared ||= backfill.status === 'history-not-shared'
          for (const type of restricted) {
            if (backfill.requested.includes(type)) {
              backfillTriggered = true
              hadSuccess = true
            } else if (backfill.status !== 'history-not-shared') {
              fail(type, backfill.failed.find((f) => f.type === type)?.error ?? backfill.status)
            }
          }
        }
        if (failed.length) retryRanges.push({ ...slice, types: failed })
      }

      if (dailies.length > 0) await GarminService.processWellness(userId, dailies)
      if (sleeps.length > 0) await GarminService.processSleep(userId, sleeps)
      if (hrv.length > 0) await GarminService.processHRV(userId, hrv)
      if (bodyComps.length > 0) await GarminService.processBodyComp(userId, bodyComps)
      if (userMetrics.length > 0) await GarminService.processUserMetrics(userId, userMetrics)
      if (activities.length > 0)
        await GarminService.processActivities(userId, activities, integration)

      const saved = payload.savedCounts
      const counts = {
        dailies: dailies.length + (saved?.dailies ?? 0),
        sleeps: sleeps.length + (saved?.sleeps ?? 0),
        hrv: hrv.length + (saved?.hrv ?? 0),
        bodyComps: bodyComps.length + (saved?.bodyComps ?? 0),
        userMetrics: userMetrics.length + (saved?.userMetrics ?? 0),
        activities: activities.length + (saved?.activities ?? 0)
      }

      if (unauthorized || (hadRefusal && !hadSuccess && !retryRanges.length)) {
        throw new AbortTaskRunError(failures.join('; '))
      }
      if (retryRanges.length) {
        const task = getCurrentTaskExecution()
        if (task?.taskId === 'ingest-garmin') {
          await task.updateRetryPayload?.({
            ...payload,
            retryRanges,
            hadSuccess,
            hadRefusal,
            savedCounts: counts
          })
        }
        throw new Error(failures.join('; '))
      }

      const recorded = await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: historyNotShared
          ? undefined
          : await unlessHistoryNotShared(
              integration.id,
              hadRefusal
                ? 'Garmin shared only some of the requested data.'
                : backfillTriggered
                  ? 'Direct pull restricted by Garmin Health API. Asynchronous backfill requested via webhooks.'
                  : null
            )
      })
      if (!recorded) return disconnected

      return {
        success: true,
        backfillTriggered,
        counts
      }
    } catch (error) {
      const recorded = await writeSyncStatus(
        integration.id,
        {
          syncStatus: 'FAILED',
          errorMessage: await unlessHistoryNotShared(
            integration.id,
            error instanceof Error ? error.message : 'Unknown error'
          )
        },
        { ingestionFailed: true }
      )
      if (!recorded) return disconnected
      throw error
    }
  }
}

registerTaskHandler(
  'ingest-garmin',
  withFuelingRefresh(
    'IngestGarmin',
    (payload: Parameters<typeof GarminService.runIngestGarmin>[0]) =>
      GarminService.runIngestGarmin(payload)
  )
)
