import type { Integration } from '@prisma/client'
import { isMaxHeartRateUnit, withPlausibleHeartRateUnit } from '../../shared/heart-rate-units'
import { stepIntensity } from '../../shared/planned-step-reading'
import { cutAtCharacters } from '../../shared/truncate-text'
import { prescribedStepLength } from '../../shared/planned-step-distance'
import { powerZoneTargetWatts, zoneTargetBounds } from '../../shared/step-zone-targets'
import { ensureValidGarminToken } from './garmin'
import { isWholeSession, sportFamily } from '../../shared/sport-family'
import { isHike, normalizeWorkoutSport } from '../../shared/workout-support-matrix'

export type GarminTargetThresholds = {
  ftp?: number
  lthr?: number
  maxHr?: number
  hrZones?: Array<{ name?: string; min?: number; max?: number }> | null
  powerZones?: Array<{ name?: string; min?: number; max?: number }> | null
  paceZones?: Array<{ name?: string; min?: number; max?: number }> | null
}

type GarminTargetFields = {
  targetType: string
  targetValueLow?: number
  targetValueHigh?: number
  secondaryTargetType?: string
  secondaryTargetValueLow?: number
  secondaryTargetValueHigh?: number
}

export type GarminMetricCandidate = {
  kind: 'POWER' | 'HEART_RATE' | 'PACE' | 'CADENCE'
  targetValue?: number
  targetValueLow?: number
  targetValueHigh?: number
}

const WORKOUT_PROVIDER = 'COACH_WATTZ'
/** Training API V2 caps workoutProvider / workoutSourceId at 20 characters. */
const GARMIN_SOURCE_ID_MAX_LEN = 20
/** Garmin refuses longer texts, and those of generated workouts can be long. */
const GARMIN_DESCRIPTION_MAX_LEN = 1024
const GARMIN_STEP_DESCRIPTION_MAX_LEN = 512
const GARMIN_REQUEST_TIMEOUT_MS = 30_000
const GARMIN_TRAINING_WORKOUT_V2 = 'https://apis.garmin.com/training-api/workout/v2'
const GARMIN_TRAINING_WORKOUT_CREATE_V2 = 'https://apis.garmin.com/workoutportal/workout/v2'
const GARMIN_TRAINING_SCHEDULE = 'https://apis.garmin.com/training-api/schedule'

/**
 * Build a stable, unique workoutSourceId for Garmin (max 20 chars).
 * Prefer the planned workout id (hyphens stripped); fall back to provider name.
 */
export function toGarminWorkoutSourceId(value: unknown): string {
  const compact = String(value ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '')
  if (!compact) return WORKOUT_PROVIDER
  return compact.slice(0, GARMIN_SOURCE_ID_MAX_LEN)
}

function getGarminHeaders(accessToken: string) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`
  }
}

function shorten(text: string, maxLength: number): string {
  return text.length > maxLength ? `${cutAtCharacters(text, maxLength - 1).trimEnd()}…` : text
}

/** An answer of Garmin that is not a success. */
export class GarminRequestError extends Error {
  override name = 'GarminRequestError'
  constructor(
    action: string,
    readonly status: number,
    body: string
  ) {
    super(`Garmin ${action} failed (${status}): ${body}`)
  }
}

async function requestGarmin(
  integration: Integration,
  action: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  body?: unknown
): Promise<Response> {
  const response = await fetch(url, {
    method,
    headers: getGarminHeaders(integration.accessToken),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(GARMIN_REQUEST_TIMEOUT_MS)
  })
  if (response.ok) return response
  const text = await response.text().catch(() => response.statusText)
  throw new GarminRequestError(action, response.status, text)
}

function normalizeRelativeFraction(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  if (value > 3) return value / 100
  return value
}

function isRelativePowerUnits(units: unknown): boolean {
  const normalized = String(units || '')
    .trim()
    .toLowerCase()
  return (
    normalized.includes('%') || normalized === '' || normalized === 'ftp' || normalized === '%ftp'
  )
}

function isRelativeHeartRateUnits(units: unknown): boolean {
  const normalized = String(units || '')
    .trim()
    .toLowerCase()
  return (
    isMaxHeartRateUnit(units) ||
    normalized.includes('%') ||
    normalized === '' ||
    normalized === 'lthr'
  )
}

function toAbsolutePower(
  value: number,
  units: unknown,
  thresholds: GarminTargetThresholds
): number | null {
  if (!isRelativePowerUnits(units)) return Math.round(value)
  const ftp = Number(thresholds.ftp)
  if (!ftp) return null
  return Math.round(normalizeRelativeFraction(value) * ftp)
}

function toAbsoluteHeartRate(
  value: number,
  units: unknown,
  thresholds: GarminTargetThresholds
): number | null {
  if (!isRelativeHeartRateUnits(units)) return Math.round(value)
  const usesMaxHr = isMaxHeartRateUnit(units)
  const basis = Number(usesMaxHr ? thresholds.maxHr : thresholds.lthr)
  if (!basis) return null
  return Math.round(normalizeRelativeFraction(value) * basis)
}

function isZoneUnits(units: unknown): boolean {
  return String(units || '')
    .toLowerCase()
    .includes('zone')
}

/** A zone target in the units of the athlete's zones: watts, bpm or m/s. */
function resolveZoneTarget(
  kind: 'POWER' | 'HEART_RATE' | 'PACE',
  target: any,
  thresholds: GarminTargetThresholds
): GarminMetricCandidate | null {
  const bounds =
    kind === 'POWER'
      ? powerZoneTargetWatts(target, thresholds.powerZones)
      : zoneTargetBounds(target, kind === 'PACE' ? thresholds.paceZones : thresholds.hrZones)
  if (!bounds) return null
  const round = (value: number) => (kind === 'PACE' ? value : Math.round(value))
  return { kind, targetValueLow: round(bounds.low), targetValueHigh: round(bounds.high) }
}

function extractCadenceValue(cadence: unknown): number | null {
  if (typeof cadence === 'number' && Number.isFinite(cadence)) return cadence
  if (cadence && typeof cadence === 'object') {
    const value = Number((cadence as any).value)
    if (Number.isFinite(value)) return value
  }
  return null
}

function collectMetricCandidates(
  step: any,
  thresholds: GarminTargetThresholds = {}
): GarminMetricCandidate[] {
  const candidates: GarminMetricCandidate[] = []
  const power = step?.power
  const hr = withPlausibleHeartRateUnit(step?.heartRate || step?.hr, step?.type)
  const pace = step?.pace
  const cadence = extractCadenceValue(step?.cadence)

  // A target whose conversion needs an unknown threshold is left out
  const push = (kind: 'POWER' | 'HEART_RATE', target: any, convert: typeof toAbsolutePower) => {
    if (target?.range) {
      const low = convert(Number(target.range.start) || 0, target.units, thresholds)
      const high = convert(Number(target.range.end) || 0, target.units, thresholds)
      if (low !== null && high !== null) {
        candidates.push({
          kind,
          targetValueLow: Math.min(low, high),
          targetValueHigh: Math.max(low, high)
        })
      }
    } else if (typeof target?.value === 'number') {
      const value = convert(target.value, target.units, thresholds)
      if (value !== null) candidates.push({ kind, targetValue: value })
    }
  }
  const pushZone = (kind: 'POWER' | 'HEART_RATE' | 'PACE', target: any) => {
    const candidate = resolveZoneTarget(kind, target, thresholds)
    if (candidate) candidates.push(candidate)
  }

  if (isZoneUnits(power?.units)) pushZone('POWER', power)
  else push('POWER', power, toAbsolutePower)
  if (isZoneUnits(hr?.units)) pushZone('HEART_RATE', hr)
  else push('HEART_RATE', hr, toAbsoluteHeartRate)

  if (isZoneUnits(pace?.units)) {
    pushZone('PACE', pace)
  } else if (pace?.units === 'm/s' && pace.range) {
    const start = Number(pace.range.start) || 0
    const end = Number(pace.range.end) || 0
    candidates.push({
      kind: 'PACE',
      targetValueLow: Math.min(start, end),
      targetValueHigh: Math.max(start, end)
    })
  } else if (pace?.units === 'm/s' && typeof pace.value === 'number') {
    candidates.push({ kind: 'PACE', targetValue: pace.value })
  }

  if (step.cadenceRange) {
    const { start, end } = step.cadenceRange
    candidates.push({
      kind: 'CADENCE',
      targetValueLow: Math.min(start, end),
      targetValueHigh: Math.max(start, end)
    })
  } else if (cadence != null) {
    candidates.push({ kind: 'CADENCE', targetValue: cadence })
  }

  return candidates
}

/** The metric a step names as its primary target, in Garmin's name for it. */
function primaryTargetKind(step: any): GarminMetricCandidate['kind'] | null {
  const primary = String(step?.primaryTarget || '')
    .trim()
    .toLowerCase()
  if (['heartrate', 'heart_rate', 'hr'].includes(primary)) return 'HEART_RATE'
  if (primary === 'power') return 'POWER'
  if (primary === 'pace') return 'PACE'
  return null
}

/** Sport-aware metric priority for primary/secondary Garmin targets. */
function metricPriorityForSport(sport: string): GarminMetricCandidate['kind'][] {
  if (sport === 'RUNNING') return ['PACE', 'HEART_RATE', 'POWER', 'CADENCE']
  if (sport === 'CYCLING') return ['POWER', 'HEART_RATE', 'CADENCE', 'PACE']
  return ['POWER', 'HEART_RATE', 'PACE', 'CADENCE']
}

const POWER_MARGIN_WATTS = 10
const CADENCE_MARGIN = 5
/** For heart rate and pace, as in the FIT files. */
const RELATIVE_MARGIN = 0.02

/**
 * A single value as the range around it. Garmin takes values only as a low and a high one:
 * `targetValue` is the number of a zone there, so 200 W would ask for zone 200.
 */
function asTargetRange(candidate: GarminMetricCandidate): GarminMetricCandidate | null {
  const low = candidate.targetValueLow ?? candidate.targetValue ?? 0
  const high = candidate.targetValueHigh ?? candidate.targetValue ?? 0
  if (!(high > 0)) return null
  if (low !== high) return { kind: candidate.kind, targetValueLow: low, targetValueHigh: high }

  const margin =
    candidate.kind === 'POWER'
      ? POWER_MARGIN_WATTS
      : candidate.kind === 'CADENCE'
        ? CADENCE_MARGIN
        : high * RELATIVE_MARGIN
  const round = (value: number) =>
    candidate.kind === 'PACE' ? Number(value.toFixed(3)) : Math.round(value)
  return {
    kind: candidate.kind,
    targetValueLow: Math.max(0, round(high - margin)),
    targetValueHigh: round(high + margin)
  }
}

function candidateToFields(
  candidate: GarminMetricCandidate,
  prefix: 'primary' | 'secondary'
): Record<string, unknown> {
  const { kind, targetValueLow: low, targetValueHigh: high } = candidate
  return prefix === 'primary'
    ? { targetType: kind, targetValueLow: low, targetValueHigh: high }
    : { secondaryTargetType: kind, secondaryTargetValueLow: low, secondaryTargetValueHigh: high }
}

function supportsSecondaryTarget(sport: string): boolean {
  // Training API V2 documents secondary targets for CYCLING (accessory).
  return sport === 'CYCLING'
}

/** The step's targets in watts, bpm, m/s or rpm. The one the athlete should follow comes first. */
export function rankedStepTargets(
  step: any,
  sport: string,
  thresholds: GarminTargetThresholds = {}
): GarminMetricCandidate[] {
  const chosen = primaryTargetKind(step)
  const priority = metricPriorityForSport(sport)
  if (chosen) priority.unshift(chosen)
  return collectMetricCandidates(step, thresholds).sort(
    (a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind)
  )
}

function getTargets(
  step: any,
  sport: string,
  thresholds: GarminTargetThresholds = {}
): GarminTargetFields {
  const ranked = rankedStepTargets(step, sport, thresholds).flatMap(
    (candidate) => asTargetRange(candidate) ?? []
  )

  const primary = ranked[0]
  if (!primary) return { targetType: 'OPEN' }

  const fields: GarminTargetFields = {
    ...(candidateToFields(primary, 'primary') as GarminTargetFields)
  }

  // V2: OPEN cannot be primary when a secondary target is present.
  if (supportsSecondaryTarget(sport)) {
    const secondary = ranked.find((candidate) => candidate.kind !== primary.kind)
    if (secondary) Object.assign(fields, candidateToFields(secondary, 'secondary'))
  }
  return fields
}

/** "1:40/100m", "140-150 bpm" or "RPE 6" for the targets of a swim step. */
function swimTargetText(step: any, thresholds: GarminTargetThresholds): string {
  const texts = collectMetricCandidates(step, thresholds).flatMap((candidate) => {
    const low = candidate.targetValueLow ?? candidate.targetValue
    const high = candidate.targetValueHigh ?? candidate.targetValue
    if (low === undefined || !high) return []
    const range = (from: string | number, to: string | number) =>
      from === to ? `${from}` : `${from}-${to}`
    if (candidate.kind === 'HEART_RATE') return [`${low ? range(low, high) : `<${high}`} bpm`]
    if (candidate.kind !== 'PACE') return []
    const clock = (speed: number) => {
      const seconds = Math.round(100 / speed)
      return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    }
    return [`${low ? range(clock(high), clock(low)) : `>${clock(high)}`}/100m`]
  })
  if (Number(step?.rpe) > 0) texts.push(`RPE ${step.rpe}`)
  return texts.join(', ')
}

function getRepeatCount(step: any): number {
  const repsRaw = Number(step?.reps ?? step?.repeat ?? step?.intervals ?? 1)
  return Number.isFinite(repsRaw) && repsRaw > 0 ? Math.floor(repsRaw) : 1
}

function buildWorkoutStep(
  step: any,
  stepOrder: number,
  sport: string,
  thresholds: GarminTargetThresholds
): Record<string, unknown> {
  const length = prescribedStepLength(step, sport)
  const durationType = length.type.toUpperCase()
  const durationValue = Math.round(length.value)
  // The target fields of a pool swim are not publicly documented, so the athlete reads the target
  // in the step and the watch gets an open one.
  const isSwim = sport === 'LAP_SWIMMING'
  const targets = isSwim ? { targetType: 'OPEN' } : getTargets(step, sport, thresholds)
  const targetText = isSwim ? swimTargetText(step, thresholds) : ''
  const nameLimit = GARMIN_STEP_DESCRIPTION_MAX_LEN - (targetText ? targetText.length + 3 : 0)
  const description = [shorten(step.name || '', nameLimit), targetText].filter(Boolean).join(' - ')

  return {
    type: 'WorkoutStep',
    stepOrder,
    intensity: stepIntensity(step.type).toUpperCase(),
    description: description || undefined,
    durationType,
    ...(durationValue > 0 ? { durationValue } : {}),
    ...(durationType === 'DISTANCE' ? { durationValueType: 'METER' } : {}),
    ...targets
  }
}

/**
 * Convert canonical nested steps into Garmin V2 steps, preserving
 * WorkoutRepeatStep groups instead of unrolling them.
 * stepOrder is assigned globally (parent repeat before its children), matching V2 examples.
 */
function buildGarminSteps(
  steps: any[],
  sport: string,
  thresholds: GarminTargetThresholds
): Record<string, unknown>[] {
  let stepOrder = 1

  const convert = (step: any): Record<string, unknown> | null => {
    if (!step) return null
    const nested = Array.isArray(step.steps) ? step.steps.filter(Boolean) : []
    const reps = getRepeatCount(step)

    if (nested.length > 0) {
      const repeatOrder = stepOrder++
      const childSteps = nested
        .map((child: any) => convert(child))
        .filter(
          (child: Record<string, unknown> | null): child is Record<string, unknown> => child != null
        )
      return {
        type: 'WorkoutRepeatStep',
        stepOrder: repeatOrder,
        repeatType: 'REPEAT_UNTIL_STEPS_CMPLT',
        repeatValue: reps,
        steps: childSteps
      }
    }

    if (reps > 1) {
      const repeatOrder = stepOrder++
      return {
        type: 'WorkoutRepeatStep',
        stepOrder: repeatOrder,
        repeatType: 'REPEAT_UNTIL_STEPS_CMPLT',
        repeatValue: reps,
        steps: [buildWorkoutStep(step, stepOrder++, sport, thresholds)]
      }
    }

    return buildWorkoutStep(step, stepOrder++, sport, thresholds)
  }

  return (steps || [])
    .map((step) => convert(step))
    .filter((step): step is Record<string, unknown> => step != null)
}

/** Count leaf WorkoutSteps for the 100-step single-sport limit. */
export function countGarminWorkoutSteps(steps: Record<string, unknown>[]): number {
  let count = 0
  const visit = (list: Record<string, unknown>[]) => {
    for (const step of list || []) {
      if (step?.type === 'WorkoutRepeatStep' && Array.isArray(step.steps)) {
        visit(step.steps as Record<string, unknown>[])
      } else {
        count += 1
      }
    }
  }
  visit(steps)
  return count
}

export function buildGarminTrainingPayload(
  workout: any,
  thresholds: GarminTargetThresholds = {},
  options: { ownerId?: string | number | null; sourceId?: string | null } = {}
) {
  const sport = mapSportToGarmin(workout.type)
  const garminSteps = buildGarminSteps(workout?.steps || [], sport, thresholds)
  const stepCount = countGarminWorkoutSteps(garminSteps)
  if (stepCount > 100) {
    // Avoid importing h3 here — this module is pulled into Trigger.dev builds.
    const error = new Error(
      `Garmin workouts are limited to 100 steps (this workout has ${stepCount}).`
    ) as Error & { statusCode: number }
    error.statusCode = 422
    throw error
  }

  const ownerId = toGarminOwnerId(options.ownerId)
  const workoutSourceId = toGarminWorkoutSourceId(
    options.sourceId ?? workout?.id ?? workout?.sourceId
  )

  return {
    ...(ownerId != null ? { ownerId } : {}),
    workoutName: workout.title,
    description: shorten(workout.description || '', GARMIN_DESCRIPTION_MAX_LEN),
    sport,
    estimatedDurationInSecs: Number(workout.durationSec) || undefined,
    estimatedDistanceInMeters: Number(workout.distanceMeters) || undefined,
    workoutProvider: WORKOUT_PROVIDER,
    workoutSourceId,
    isSessionTransitionEnabled: false,
    segments: [
      {
        segmentOrder: 1,
        sport,
        steps: garminSteps
      }
    ]
  }
}

/**
 * Training API V2 `ownerId` is a Java Long (Garmin Connect numeric id).
 * Wellness `/user/id` returns a UUID — that must never be sent as ownerId.
 */
export function toGarminOwnerId(value: unknown): number | undefined {
  if (value == null) return undefined
  const raw = String(value).trim()
  if (!raw || !/^\d+$/.test(raw)) return undefined
  const asNumber = Number(raw)
  if (!Number.isSafeInteger(asNumber) || asNumber <= 0) return undefined
  return asNumber
}

export function toGarminWorkoutId(value: unknown): number | undefined {
  return toGarminOwnerId(value)
}

function stripInvalidOwnerId(payload: Record<string, unknown>): Record<string, unknown> {
  const body = { ...payload }
  const ownerId = toGarminOwnerId(body.ownerId)
  if (ownerId != null) body.ownerId = ownerId
  else delete body.ownerId
  return body
}

/** Count leaf steps from a Garmin create/retrieve response (segments or legacy top-level). */
export function countStepsInGarminWorkoutResponse(workout: unknown): number {
  if (!workout || typeof workout !== 'object') return 0
  const value = workout as Record<string, unknown>
  const segments = Array.isArray(value.segments) ? value.segments : []
  let count = 0
  for (const segment of segments) {
    const steps = Array.isArray((segment as any)?.steps) ? (segment as any).steps : []
    count += countGarminWorkoutSteps(steps)
  }
  if (count > 0) return count
  if (Array.isArray(value.steps)) return countGarminWorkoutSteps(value.steps as any[])
  return 0
}

async function fetchGarminWorkout(
  integration: Integration,
  workoutId: string
): Promise<Record<string, unknown> | null> {
  const response = await requestGarmin(
    integration,
    'read workout',
    'GET',
    `${GARMIN_TRAINING_WORKOUT_V2}/${workoutId}`
  )
  return response.json().catch(() => null)
}

export async function createGarminWorkout(integration: Integration, payload: any) {
  const validIntegration = await ensureValidGarminToken(integration)
  // Create does not require ownerId. Never inject the wellness UUID.
  const numericExternalOwnerId = toGarminOwnerId(validIntegration.externalUserId)
  const body = stripInvalidOwnerId({
    ...(payload || {}),
    ...(numericExternalOwnerId != null ? { ownerId: numericExternalOwnerId } : {})
  })
  // Create must not send workoutId (server assigns it).
  delete body.workoutId

  // Prefer training-api (same host as retrieve/update). Fall back to workoutportal from the docs.
  const createUrls = [GARMIN_TRAINING_WORKOUT_V2, GARMIN_TRAINING_WORKOUT_CREATE_V2]
  let lastError: Error | undefined
  for (const url of createUrls) {
    let response: Response
    try {
      response = await requestGarmin(validIntegration, 'create workout', 'POST', url, body)
    } catch (error) {
      if (!(error instanceof GarminRequestError) || ![404, 405].includes(error.status)) throw error
      lastError = error
      continue
    }

    const created = await response.json()
    const createdId = toGarminWorkoutId(created?.workoutId ?? created?.id)
    if (countStepsInGarminWorkoutResponse(created) > 0) return created
    if (createdId != null) {
      // Some create responses omit the segments, so the stored workout tells.
      const retrieved = await fetchGarminWorkout(validIntegration, String(createdId)).catch(
        () => null
      )
      // A failed look says nothing about the steps, and a second workout would be a double.
      if (!retrieved || countStepsInGarminWorkoutResponse(retrieved) > 0) return created
      await deleteGarminWorkout(validIntegration, String(createdId)).catch((error) =>
        console.warn(`[Garmin] Empty workout ${createdId} was not removed:`, error)
      )
    }
    lastError = new GarminRequestError(
      'create workout',
      200,
      `created workout ${createdId ?? 'unknown'} has no steps`
    )
  }

  throw lastError
}

export async function updateGarminWorkout(
  integration: Integration,
  workoutId: string,
  payload: any
) {
  const validIntegration = await ensureValidGarminToken(integration)
  const numericWorkoutId = toGarminWorkoutId(workoutId)
  if (numericWorkoutId == null) {
    const err = new Error(
      `Garmin update workout requires numeric workoutId (got ${String(workoutId)})`
    ) as Error & { code?: string }
    err.code = 'GARMIN_WORKOUT_ID_INVALID'
    throw err
  }

  let ownerId =
    toGarminOwnerId(payload?.ownerId) ?? toGarminOwnerId(validIntegration.externalUserId)

  // Wellness externalUserId is a UUID; resolve numeric ownerId from the existing workout.
  if (ownerId == null) {
    const existing = await fetchGarminWorkout(validIntegration, String(numericWorkoutId))
    ownerId = toGarminOwnerId(existing?.ownerId)
  }

  if (ownerId == null) {
    const err = new Error(
      'Garmin update workout requires numeric ownerId (wellness UUID cannot be used)'
    ) as Error & { code?: string }
    err.code = 'GARMIN_OWNER_ID_REQUIRED'
    throw err
  }

  // V2 rejects updates when path workoutId does not match body.workoutId (null → this error).
  const body = stripInvalidOwnerId({
    ...(payload || {}),
    workoutId: numericWorkoutId,
    ownerId
  })
  await requestGarmin(
    validIntegration,
    'update workout',
    'PUT',
    `${GARMIN_TRAINING_WORKOUT_V2}/${numericWorkoutId}`,
    body
  )
  return { success: true }
}

/** Something that Garmin no longer has counts as removed. */
async function deleteAtGarmin(integration: Integration, action: string, url: string) {
  const validIntegration = await ensureValidGarminToken(integration)
  try {
    await requestGarmin(validIntegration, action, 'DELETE', url)
  } catch (error) {
    if (!(error instanceof GarminRequestError) || ![404, 410].includes(error.status)) throw error
  }
}

export async function deleteGarminWorkout(integration: Integration, workoutId: string) {
  await deleteAtGarmin(integration, 'delete workout', `${GARMIN_TRAINING_WORKOUT_V2}/${workoutId}`)
}

export async function deleteGarminWorkoutSchedule(integration: Integration, scheduleId: string) {
  await deleteAtGarmin(integration, 'delete schedule', `${GARMIN_TRAINING_SCHEDULE}/${scheduleId}`)
}

export async function createGarminWorkoutSchedule(
  integration: Integration,
  payload: { workoutId: number | string; date: string }
) {
  const validIntegration = await ensureValidGarminToken(integration)
  const response = await requestGarmin(
    validIntegration,
    'create schedule',
    'POST',
    GARMIN_TRAINING_SCHEDULE,
    payload
  )
  return response.json()
}

export function extractGarminScheduleId(response: unknown): string {
  if (response == null) return ''
  if (typeof response === 'string' || typeof response === 'number') return String(response)
  if (typeof response === 'object') {
    const value = response as Record<string, unknown>
    const id = value.scheduleId ?? value.id ?? value.schedule_id
    if (id != null) return String(id)
  }
  return ''
}

export async function updateGarminWorkoutSchedule(
  integration: Integration,
  scheduleId: string,
  payload: { workoutId: number | string; date: string }
) {
  const validIntegration = await ensureValidGarminToken(integration)
  await requestGarmin(
    validIntegration,
    'update schedule',
    'PUT',
    `${GARMIN_TRAINING_SCHEDULE}/${scheduleId}`,
    payload
  )
  return { success: true }
}

export function buildGarminCoursePayload(workout: any) {
  const points = Array.isArray(workout?.geoPoints) ? workout.geoPoints : []
  if (points.length < 2) {
    throw new Error('Course publish requires at least 2 geoPoints (lat/lng)')
  }

  return {
    courseName: workout.title,
    description: workout.description || '',
    distance: Number(workout.distanceMeters) || 0,
    elevationGain: Number(workout.elevationGain || 0),
    elevationLoss: Number(workout.elevationLoss || 0),
    activityType: mapCourseActivityToGarmin(workout.type),
    coordinateSystem: 'WGS84',
    geoPoints: points.map((p: any) => ({
      latitude: Number(p.latitude ?? p.lat),
      longitude: Number(p.longitude ?? p.lng),
      elevation: p.elevation != null ? Number(p.elevation) : undefined
    }))
  }
}

export function mapCourseActivityToGarmin(type: string): string {
  const t = (type || '').toLowerCase()
  if (t.includes('trail')) return 'TRAIL_RUNNING'
  if (t.includes('run')) return 'RUNNING'
  if (t.includes('hike')) return 'HIKING'
  if (t.includes('mountain')) return 'MOUNTAIN_BIKING'
  if (t.includes('gravel')) return 'GRAVEL_CYCLING'
  if (t.includes('ride') || t.includes('cycle') || t.includes('bike')) return 'ROAD_CYCLING'
  return 'OTHER'
}

export async function createGarminCourse(integration: Integration, payload: any) {
  const validIntegration = await ensureValidGarminToken(integration)
  const response = await fetch('https://apis.garmin.com/training-api/courses/v1/course', {
    method: 'POST',
    headers: getGarminHeaders(validIntegration.accessToken),
    body: JSON.stringify(payload)
  })

  if (!response.ok) {
    const error = await response.text().catch(() => response.statusText)
    throw new Error(`Garmin create course failed (${response.status}): ${error}`)
  }

  return response.json()
}

/**
 * Map Coach Watts sport types to Training API V2 sport enums.
 * V2 single-segment sports: RUNNING, CYCLING, LAP_SWIMMING, STRENGTH_TRAINING,
 * CARDIO_TRAINING, GENERIC, YOGA, PILATES.
 */
export function mapSportToGarmin(type: string): string {
  const normalized = String(type || '').trim()
  const map: Record<string, string> = {
    Run: 'RUNNING',
    TrailRun: 'RUNNING',
    Ride: 'CYCLING',
    VirtualRide: 'CYCLING',
    GravelRide: 'CYCLING',
    MountainBikeRide: 'CYCLING',
    Swim: 'LAP_SWIMMING',
    Strength: 'STRENGTH_TRAINING',
    WeightTraining: 'STRENGTH_TRAINING',
    Yoga: 'YOGA',
    Pilates: 'PILATES',
    Walk: 'GENERIC',
    Hike: 'GENERIC'
  }
  if (map[normalized]) return map[normalized]!

  const lower = normalized.toLowerCase()
  if (isWholeSession(normalized)) return 'GENERIC'
  if (lower.includes('swim')) return 'LAP_SWIMMING'
  if (lower.includes('yoga')) return 'YOGA'
  if (lower.includes('pilates')) return 'PILATES'
  if (sportFamily(normalized) === 'Strength') return 'STRENGTH_TRAINING'
  if (lower.includes('run')) return 'RUNNING'
  // `VirtualSki` is no virtual ride
  if (lower.includes('ski')) return 'GENERIC'
  const known = normalizeWorkoutSport(normalized)
  if (known === 'ride' || lower.includes('virtual')) return 'CYCLING'
  return known === 'run' && !lower.includes('walk') && !isHike(normalized) ? 'RUNNING' : 'GENERIC'
}
