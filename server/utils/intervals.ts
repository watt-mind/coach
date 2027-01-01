import { parseIntervalsActivityDate } from './intervals-dates'
import type { Integration } from '@prisma/client'
import { calculateAge, formatUserDate } from './date'
import { roundToTwoDecimals, roundOptionalInt } from './number'
import { mergeWorkoutTags } from './workout-tags'

import { DEFAULT_WORKOUT_START_TIME } from './nutrition-domain/workout'
import { WorkoutConverter } from './workout-converter'
import { WorkoutParser } from './workout-parser'
import { isMaxHeartRateUnit, withPlausibleHeartRateUnit } from '../../shared/heart-rate-units'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot,
  type ZoneProfileSnapshot
} from '../../shared/structured-workout-contract'
import { getTargetMidpoint } from '../../shared/planned-step-distance'
import { paceToMps } from '../../shared/pace-units'
import { zoneTargetBounds } from '../../shared/step-zone-targets'
import {
  getSwimStructureStats,
  normalizeSwimStructure,
  shouldReparseSwimDescription
} from './swim-structure'
import { IntegrationAuthError } from './integration-errors'
import { excerptUpstreamBody } from './upstream-error'
import { readIntervalsFitness, readIntervalsLoad } from './intervals-loads'

function getIntervalsHeaders(integration: Integration): Record<string, string> {
  // If we have a scope or refresh token, it's an OAuth integration
  if (integration.scope || integration.refreshToken) {
    return { Authorization: `Bearer ${integration.accessToken}` }
  }

  // Otherwise, assume it's a legacy API Key integration
  const auth = Buffer.from(`API_KEY:${integration.accessToken}`).toString('base64')
  return { Authorization: `Basic ${auth}` }
}

/** Throws for a 401 or 403, so that the caller's generic error only covers other statuses. */
function throwIfIntervalsAuthFailure(status: number, integrationId: string): void {
  if (status !== 401 && status !== 403) return

  throw new IntegrationAuthError({
    provider: 'intervals',
    integrationId,
    statusCode: status,
    code: status === 403 ? 'AUTH_MISSING' : 'AUTH_REVOKED',
    message:
      status === 403
        ? 'Intervals.icu denied access. Please reconnect Intervals.icu and allow all requested permissions.'
        : 'Intervals.icu authorization expired or was revoked. Please reconnect Intervals.icu.'
  })
}

function getIntervalsAthleteId(integration: Integration): string {
  // Use '0' for OAuth integrations as recommended by Intervals.icu docs for Bearer tokens
  if (integration.scope || integration.refreshToken) {
    return '0'
  }
  return integration.externalUserId || 'i0'
}

export function isIntervalsEventId(eventId: string | null | undefined): eventId is string {
  return typeof eventId === 'string' && /^\d+$/.test(eventId.trim())
}

export function normalizeIntervalsSportType(type?: string | null): string {
  if (!type) return 'Ride'
  if (type === 'Gym') return 'WeightTraining'
  if (type === 'Active Recovery') return 'Ride'
  // Intervals.icu refuses a sport it doesn't know, such as a triathlon.
  if (['Brick', 'Rest', 'Triathlon', 'Duathlon', 'Aquathlon'].includes(type)) return 'Other'
  return type
}

interface IntervalsActivity {
  id: string
  start_date: string // UTC timestamp
  start_date_local: string
  name: string
  description?: string
  type: string
  moving_time: number
  elapsed_time?: number
  duration?: number
  distance?: number
  total_elevation_gain?: number

  // Power metrics
  average_watts?: number
  max_watts?: number
  normalized_power?: number
  icu_average_watts?: number
  icu_weighted_avg_watts?: number
  icu_ftp?: number
  icu_joules?: number
  icu_variability_index?: number
  icu_power_hr?: number
  icu_efficiency_factor?: number

  // Heart rate
  average_heartrate?: number
  max_heartrate?: number

  // Cadence
  average_cadence?: number
  max_cadence?: number

  // Speed
  average_speed?: number

  // Training load
  icu_training_load?: number
  icu_intensity?: number
  icu_hrss?: number
  trimp?: number
  tss?: number
  intensity?: number

  // Training status
  icu_ctl?: number
  icu_atl?: number

  // Subjective
  perceived_exertion?: number
  session_rpe?: number
  feel?: number

  // Performance
  decoupling?: number
  polarization_index?: number

  // Environmental
  average_temp?: number
  trainer?: boolean

  // Balance
  avg_lr_balance?: number

  // Streams available
  stream_types?: string[]

  // Linked Event
  paired_event_id?: string | number
  device_name?: string
  deviceName?: string

  [key: string]: any
}

interface IntervalsWellness {
  id: string
  restingHR?: number
  hrv?: number
  hrvSDNN?: number
  sleepSecs?: number
  sleepScore?: number
  sleepQuality?: number
  avgSleepingHR?: number
  readiness?: number
  soreness?: number
  fatigue?: number
  stress?: number
  mood?: number
  motivation?: number
  weight?: number
  spO2?: number
  ctl?: number
  atl?: number
  comments?: string
  vo2max?: number
  bodyFat?: number
  abdomen?: number
  injury?: string
  lactate?: number
  systolic?: number
  diastolic?: number
  hydration?: string
  hydrationVolume?: number
  respiration?: number
  bloodGlucose?: number
  menstrualPhase?: string
  kcalConsumed?: number | null
  carbohydrates?: number | null
  protein?: number | null
  fatTotal?: number | null
  locked?: boolean | null
  tags?: string[]
  alcohol?: number
  [key: string]: any
}

interface IntervalsAthlete {
  id: string
  email: string
  name: string
}

interface IntervalsPlannedWorkout {
  id: string
  start_date_local: string
  end_date_local?: string
  name: string
  description?: string
  type?: string
  category?: string
  duration?: number
  distance?: number
  tss?: number
  work?: number
  workout_doc?: any
  for_week?: boolean
  [key: string]: any
}

const INTERVALS_MAX_REQUESTS_PER_SECOND = 10
const INTERVALS_MAX_REQUESTS_PER_TEN_SECONDS = 100
const INTERVALS_REQUEST_WINDOW_MS = 1000
const INTERVALS_REQUEST_WINDOW_LONG_MS = 10_000
const INTERVALS_FETCH_TIMEOUT_MS = 30_000

const intervalsRequestTimestamps: number[] = []
let intervalsRateLimitQueue: Promise<void> = Promise.resolve()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function pruneIntervalsRequestTimestamps(now: number) {
  while (
    intervalsRequestTimestamps.length > 0 &&
    now - intervalsRequestTimestamps[0]! >= INTERVALS_REQUEST_WINDOW_LONG_MS
  ) {
    intervalsRequestTimestamps.shift()
  }
}

async function waitForIntervalsRateLimitSlot(): Promise<void> {
  const scheduled = intervalsRateLimitQueue.then(async () => {
    while (true) {
      const now = Date.now()
      pruneIntervalsRequestTimestamps(now)

      const requestsInLastSecond = intervalsRequestTimestamps.filter(
        (timestamp) => now - timestamp < INTERVALS_REQUEST_WINDOW_MS
      )
      const requestsInLastTenSeconds = intervalsRequestTimestamps.length

      let waitMs = 0

      if (requestsInLastSecond.length >= INTERVALS_MAX_REQUESTS_PER_SECOND) {
        const oldestInShortWindow = requestsInLastSecond[0]!
        waitMs = Math.max(waitMs, INTERVALS_REQUEST_WINDOW_MS - (now - oldestInShortWindow) + 5)
      }

      if (requestsInLastTenSeconds >= INTERVALS_MAX_REQUESTS_PER_TEN_SECONDS) {
        const oldestInLongWindow = intervalsRequestTimestamps[0]!
        waitMs = Math.max(waitMs, INTERVALS_REQUEST_WINDOW_LONG_MS - (now - oldestInLongWindow) + 5)
      }

      if (waitMs <= 0) {
        intervalsRequestTimestamps.push(Date.now())
        return
      }

      await sleep(waitMs)
    }
  })

  intervalsRateLimitQueue = scheduled.catch(() => {})
  await scheduled
}

function withFetchTimeout(options: RequestInit = {}): RequestInit {
  if (options.signal) {
    return options
  }

  return {
    ...options,
    signal: AbortSignal.timeout(INTERVALS_FETCH_TIMEOUT_MS)
  }
}

export function normalizeIntervalsCalendarNote(event: IntervalsPlannedWorkout, userId: string) {
  // Parse the local date string (YYYY-MM-DDTHH:mm:ss) and force to UTC midnight
  // for day-granular notes to avoid timezone shifting in the UI.
  const startDateStr = event.start_date_local.split('T')[0]
  const startDate = new Date(`${startDateStr}T00:00:00Z`)

  let endDate: Date | null = null
  if (event.end_date_local) {
    const endDateStr = event.end_date_local.split('T')[0]
    endDate = new Date(`${endDateStr}T00:00:00Z`)
  }

  return {
    userId,
    externalId: String(event.id),
    source: 'intervals',
    startDate,
    endDate,
    isWeeklyNote: event.for_week || false,
    title: event.name || 'Unnamed Note',
    description: event.description || null,
    category: event.category || 'NOTE',
    type: event.type || null,
    rawJson: event
  }
}

async function fetchWithRetry(
  url: string,
  options: RequestInit,
  retries = 3,
  backoff = 3000
): Promise<Response> {
  try {
    await waitForIntervalsRateLimitSlot()
    const response = await fetch(url, withFetchTimeout(options))

    if (response.status === 429 && retries > 0) {
      const retryAfter = response.headers.get('Retry-After')
      const retryAfterMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : NaN
      const waitTime = Number.isFinite(retryAfterMs) ? retryAfterMs : backoff

      await sleep(waitTime)

      return fetchWithRetry(url, options, retries - 1, backoff * 2)
    }

    if (response.status === 429) {
      console.warn('[Intervals API] 429 Too Many Requests. Retries exhausted.')
    }

    return response
  } catch (error) {
    if (retries > 0) {
      console.warn(
        `[Intervals API] Network error: ${error}. Retrying in ${backoff}ms... (${retries} retries left)`
      )
      await sleep(backoff)
      return fetchWithRetry(url, options, retries - 1, backoff * 2)
    }
    throw error
  }
}

export async function upsertIntervalsEvent(
  integration: Integration,
  data: {
    id?: string
    date: Date | string
    title: string
    description?: string
    type: string
    durationSec?: number
    tss?: number
    workout_doc?: any
    managedBy?: string
    startTime?: string | null
    category?: string
    priority?: string | null
    distanceMeters?: number
    movingTimeSec?: number
  },
  operation: 'POST' | 'PUT' = 'POST'
): Promise<IntervalsPlannedWorkout> {
  const athleteId = getIntervalsAthleteId(integration)
  const eventId = data.id

  if (operation === 'PUT' && (!eventId || !isIntervalsEventId(eventId))) {
    throw new Error(`Invalid or missing Intervals event ID for update: ${eventId}`)
  }

  const normalizedDate = typeof data.date === 'string' ? new Date(data.date) : data.date
  if (!(normalizedDate instanceof Date) || Number.isNaN(normalizedDate.getTime())) {
    throw new Error(`Invalid Intervals event date: ${String(data.date)}`)
  }

  // 1. Determine Category from Category OR Priority
  let category = data.category || 'WORKOUT'
  if (data.priority === 'A') category = 'RACE_A'
  else if (data.priority === 'B') category = 'RACE_B'
  else if (data.priority === 'C') category = 'RACE_C'

  // 2. Map Sport Type
  const sport = normalizeIntervalsSportType(data.type)

  // 3. Format Date (start_date_local)
  const year = normalizedDate.getUTCFullYear()
  const month = String(normalizedDate.getUTCMonth() + 1).padStart(2, '0')
  const day = String(normalizedDate.getUTCDate()).padStart(2, '0')
  const timeStr = data.startTime ? `${data.startTime.padStart(5, '0')}:00` : '06:00:00'
  const dateStr = `${year}-${month}-${day}T${timeStr}`

  // 4. Handle Description/Structure
  let combinedDescription = data.workout_doc || data.description || ''
  if (data.managedBy === 'COACH_WATTS' && !combinedDescription.includes('[CoachWatts]')) {
    combinedDescription = `${combinedDescription}\n\n[CoachWatts]`.trim()
  }

  const eventData: any = {
    start_date_local: dateStr,
    name: data.title,
    description: combinedDescription,
    category,
    type: sport
  }

  // Intervals uses the top-level duration to place the event correctly on the calendar,
  // even when a structured workout_doc is present.
  const durationSec =
    typeof data.durationSec === 'number'
      ? data.durationSec
      : typeof data.workout_doc?.duration === 'number'
        ? data.workout_doc.duration
        : null

  if (durationSec && durationSec > 0) {
    eventData.duration = durationSec
  }

  // A planned load of 0 is sent too; without one, Intervals.icu estimates its own.
  if (typeof data.tss === 'number') {
    eventData.tss = data.tss
  }

  // Only a removed distance is sent as 0.
  if (data.distanceMeters != null) {
    eventData.distance = data.distanceMeters
  }

  if (data.movingTimeSec) {
    eventData.moving_time = data.movingTimeSec
  }

  const url =
    operation === 'POST'
      ? `https://intervals.icu/api/v1/athlete/${athleteId}/events`
      : `https://intervals.icu/api/v1/athlete/${athleteId}/events/${eventId}`

  const headers = getIntervalsHeaders(integration)
  const response = await fetchWithRetry(url, {
    method: operation,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(eventData)
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error(`[upsertIntervalsEvent] ❌ Intervals.icu API error (${operation}):`, {
      status: response.status,
      errorText: excerptUpstreamBody(errorText),
      eventType: eventData.type
    })
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  const event = await response.json()
  if (operation === 'POST' && !event?.id) return event
  // Callers compare later answers with this one, so it also has what the answer leaves out.
  const { duration: _duration, tss: _tss, distance: _distance, ...sent } = eventData
  const answered = Object.entries(event ?? {}).filter(([, value]) => value != null)
  return {
    ...event,
    ...sent,
    ...(event?.duration == null && event?.moving_time == null && eventData.duration
      ? { moving_time: eventData.duration }
      : {}),
    ...(operation === 'PUT' && { id: eventId }),
    ...Object.fromEntries(answered)
  }
}

export async function deleteIntervalsEvent(
  integration: Integration,
  eventId: string
): Promise<void> {
  if (!isIntervalsEventId(eventId)) {
    console.info(
      `[deleteIntervalsEvent] skipping delete from Intervals.icu: ${eventId} is not a valid Intervals ID`
    )
    return
  }

  const athleteId = getIntervalsAthleteId(integration)
  const url = `https://intervals.icu/api/v1/athlete/${athleteId}/events/${eventId}`
  const headers = getIntervalsHeaders(integration)

  const response = await fetchWithRetry(url, {
    method: 'DELETE',
    headers
  })

  if (!response.ok && response.status !== 404) {
    console.error(
      `[deleteIntervalsEvent] ❌ Error ${response.status}: ${excerptUpstreamBody(await response.text())}`
    )
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }
}

const RACE_CATEGORIES = ['RACE_A', 'RACE_B', 'RACE_C']

/**
 * Without a start time, the event gets the one that fueling assumes. An imported race stays a race;
 * everything else is sent as a workout.
 */
function plannedWorkoutEvent(data: any) {
  return {
    ...data,
    startTime: data.startTime || DEFAULT_WORKOUT_START_TIME,
    category: RACE_CATEGORIES.includes(data.category) ? data.category : 'WORKOUT'
  }
}

export async function createIntervalsPlannedWorkout(
  integration: Integration,
  data: any
): Promise<IntervalsPlannedWorkout> {
  return upsertIntervalsEvent(integration, plannedWorkoutEvent(data), 'POST')
}

export async function updateIntervalsPlannedWorkout(
  integration: Integration,
  eventId: string,
  data: any
): Promise<IntervalsPlannedWorkout> {
  return upsertIntervalsEvent(integration, { ...plannedWorkoutEvent(data), id: eventId }, 'PUT')
}

export async function deleteIntervalsPlannedWorkout(
  integration: Integration,
  eventId: string
): Promise<void> {
  return deleteIntervalsEvent(integration, eventId)
}

/**
 * RACING EVENTS SYNC (Independent from Planned Workouts)
 */

/** Events store km and hours. Intervals.icu events have no field for a location. */
function raceMeasures(data: { distance?: number | null; expectedDuration?: number | null }) {
  return {
    distanceMeters: data.distance ? Math.round(data.distance * 1000) : undefined,
    movingTimeSec: data.expectedDuration ? Math.round(data.expectedDuration * 3600) : undefined
  }
}

export async function createIntervalsEvent(
  integration: Integration,
  data: {
    date: Date
    title: string
    description?: string
    type?: string
    priority?: string | null
    startTime?: string | null
    distance?: number | null
    expectedDuration?: number | null
    location?: string | null
  }
): Promise<IntervalsPlannedWorkout> {
  // map CoachWatts priority to Intervals category if needed via upsertIntervalsEvent
  return upsertIntervalsEvent(
    integration,
    { ...data, ...raceMeasures(data), type: data.type || 'Other' },
    'POST'
  )
}

export async function updateIntervalsEvent(
  integration: Integration,
  eventId: string,
  data: {
    date?: Date
    title?: string
    description?: string
    type?: string
    priority?: string | null
    startTime?: string | null
    distance?: number | null
    expectedDuration?: number | null
    location?: string | null
  }
): Promise<IntervalsPlannedWorkout> {
  // For updates, if fields are missing we should ideally fetch them or handle in upsertIntervalsEvent.
  // But upsertIntervalsEvent expects date/title/type.
  // In syncEventToIntervals (intervals-sync.ts), it passes the whole event object for UPDATE.
  return upsertIntervalsEvent(
    integration,
    {
      ...data,
      ...raceMeasures(data),
      id: eventId,
      date: data.date || new Date(),
      title: data.title || 'Updated Event',
      type: data.type || 'Other'
    },
    'PUT'
  )
}

/** One event of the calendar. Null only when Intervals.icu says that it does not exist. */
export async function fetchIntervalsEvent(
  integration: Integration,
  eventId: string
): Promise<IntervalsPlannedWorkout | null> {
  const athleteId = getIntervalsAthleteId(integration)
  const response = await fetchWithRetry(
    `https://intervals.icu/api/v1/athlete/${athleteId}/events/${eventId}`,
    { headers: getIntervalsHeaders(integration) }
  )
  if (response.status === 404) return null
  if (!response.ok) {
    throwIfIntervalsAuthFailure(response.status, integration.id)
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  const event = await response.json()
  if (String(event?.id) !== eventId) {
    throw new Error(`Intervals.icu returned no usable event for ${eventId}`)
  }
  return event
}

export async function fetchIntervalsPlannedWorkouts(
  integration: Integration,
  startDate: Date,
  endDate: Date
): Promise<IntervalsPlannedWorkout[]> {
  const athleteId = getIntervalsAthleteId(integration)

  const url = new URL(`https://intervals.icu/api/v1/athlete/${athleteId}/events`)
  const oldestStr = startDate.toISOString().split('T')[0]
  const newestStr = endDate.toISOString().split('T')[0]

  if (oldestStr) url.searchParams.set('oldest', oldestStr)
  if (newestStr) url.searchParams.set('newest', newestStr)

  const headers = getIntervalsHeaders(integration)

  const response = await fetchWithRetry(url.toString(), {
    headers
  })

  if (!response.ok) {
    throwIfIntervalsAuthFailure(response.status, integration.id)
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

export async function fetchIntervalsWorkouts(
  integration: Integration,
  startDate: Date,
  endDate: Date
): Promise<IntervalsActivity[]> {
  const athleteId = getIntervalsAthleteId(integration)

  const url = new URL(`https://intervals.icu/api/v1/athlete/${athleteId}/activities`)
  const oldestStr = startDate.toISOString().split('T')[0]
  const newestStr = endDate.toISOString().split('T')[0]

  if (oldestStr) url.searchParams.set('oldest', oldestStr)
  if (newestStr) url.searchParams.set('newest', newestStr)

  const headers = getIntervalsHeaders(integration)

  console.log(`[Intervals Sync] Fetching workouts from: ${url.toString()}`)

  const response = await fetchWithRetry(url.toString(), {
    headers
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error(`[Intervals Sync] ❌ Error ${response.status}: ${excerptUpstreamBody(errorText)}`)
    throwIfIntervalsAuthFailure(response.status, integration.id)
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

export async function fetchIntervalsActivity(
  integration: Integration,
  activityId: string
): Promise<IntervalsActivity> {
  const headers = getIntervalsHeaders(integration)
  const url = `https://intervals.icu/api/v1/activity/${activityId}`

  const response = await fetchWithRetry(url, { headers })

  if (!response.ok) {
    const errorText = await response.text()
    console.error(
      `[Intervals Sync] ❌ Error fetching activity ${activityId}: ${excerptUpstreamBody(errorText)}`
    )
    throw Object.assign(
      new Error(`Intervals API error: ${response.status} ${response.statusText}`),
      {
        status: response.status
      }
    )
  }

  const activity = await response.json()

  // Also fetch the intervals analysis which is often separate or missing from main payload
  try {
    const intervalsUrl = `https://intervals.icu/api/v1/activity/${activityId}/intervals`
    const intervalsResponse = await fetchWithRetry(intervalsUrl, { headers })

    if (intervalsResponse.ok) {
      const intervalsData = await intervalsResponse.json()
      if (intervalsData && Array.isArray(intervalsData.icu_intervals)) {
        activity.icu_intervals = intervalsData.icu_intervals
        activity.icu_groups = intervalsData.icu_groups
      }
    }
  } catch (error) {
    console.warn(`[Intervals Sync] Failed to fetch intervals analysis for ${activityId}:`, error)
    // Continue without intervals, don't fail the whole sync
  }

  return activity
}

export async function updateIntervalsActivityDescription(
  integration: Integration,
  activityId: string,
  description: string
): Promise<IntervalsActivity> {
  const isIntervalsActivityId = /^i?\d+$/i.test((activityId || '').trim())
  if (!isIntervalsActivityId) {
    throw new Error(`Invalid Intervals activity ID: ${activityId}`)
  }

  const headers = getIntervalsHeaders(integration)
  const url = `https://intervals.icu/api/v1/activity/${activityId}`

  const response = await fetchWithRetry(url, {
    method: 'PUT',
    headers: {
      ...headers,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ description })
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error('[updateIntervalsActivityDescription] ❌ Intervals.icu update failed:', {
      status: response.status,
      activityId,
      errorText: excerptUpstreamBody(errorText)
    })
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

export async function fetchIntervalsAthlete(
  accessToken: string,
  athleteId?: string
): Promise<IntervalsAthlete> {
  // Intervals.icu API expects Basic Auth with "API_KEY" as username and the API key as password
  // The athlete ID must be provided in the URL path

  if (!athleteId) {
    throw new Error('Athlete ID is required')
  }

  const auth = Buffer.from(`API_KEY:${accessToken}`).toString('base64')

  const response = await fetchWithRetry(`https://intervals.icu/api/v1/athlete/${athleteId}`, {
    headers: {
      Authorization: `Basic ${auth}`
    }
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error('Intervals.icu API error:', response.status, excerptUpstreamBody(errorText))
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

export async function fetchIntervalsAthleteProfile(integration: Integration) {
  const athleteId = getIntervalsAthleteId(integration)
  const headers = getIntervalsHeaders(integration)

  console.log(
    `[Intervals Sync] Fetching athlete profile from: https://intervals.icu/api/v1/athlete/${athleteId}`
  )

  // Fetch athlete data
  const athleteResponse = await fetchWithRetry(
    `https://intervals.icu/api/v1/athlete/${athleteId}`,
    {
      headers
    }
  )

  if (!athleteResponse.ok) {
    throwIfIntervalsAuthFailure(athleteResponse.status, integration.id)
    throw new Error(`Failed to fetch athlete profile: ${athleteResponse.statusText}`)
  }

  const athlete = await athleteResponse.json()
  const timezone = athlete.timezone || 'UTC'

  // Fetch recent wellness data (last 7 days)
  const today = new Date()

  const wellnessData: any[] = []
  for (let i = 0; i < 7; i++) {
    // Use the user's timezone to calculate "7 days ago" correctly relative to their day
    const date = new Date(today)
    date.setUTCDate(date.getUTCDate() - i)
    // Format in user's timezone to ensure we ask for the correct calendar day
    const dateStr = formatUserDate(date, timezone, 'yyyy-MM-dd')

    try {
      const wellnessResponse = await fetchWithRetry(
        `https://intervals.icu/api/v1/athlete/${athleteId}/wellness/${dateStr}`,
        {
          headers
        }
      )

      if (wellnessResponse.ok) {
        const wellness = await wellnessResponse.json()
        if (wellness && Object.keys(wellness).length > 0) {
          wellnessData.push({ date: dateStr, ...wellness })
        }
      }
    } catch (error) {
      // Continue on error for individual days
      console.error(`Error fetching wellness for ${dateStr}:`, error)
    }
  }

  // Extract FTP and other metrics from type settings
  let ftp: number | null = null
  let lthr: number | null = null
  let maxHR: number | null = null
  let hrZones = null
  let powerZones = null

  // Check for both new (sportSettings) and legacy (icu_type_settings) formats
  const settings =
    athlete.sportSettings && athlete.sportSettings.length > 0
      ? athlete.sportSettings
      : athlete.icu_type_settings || []

  const profiles = settings.map((s: any) => {
    // Determine zones
    const currentFtp = s.ftp || null
    const currentLthr = s.lthr || null
    const currentMaxHr = s.max_hr || null
    const currentThresholdPace = s.threshold_pace || null

    const currentHrZones = convertIntervalsZones(s.hr_zones, s.hr_zone_names, 'hr')
    const currentPowerZones = convertIntervalsZones(
      s.power_zones,
      s.power_zone_names,
      'power',
      currentFtp
    )
    // Intervals.icu pace_zones are percentages of threshold_pace (in m/s).
    const currentPaceZones = convertIntervalsZones(
      s.pace_zones,
      s.pace_zone_names,
      'pace',
      currentThresholdPace
    )

    // Extended Settings
    const warmupTime = s.warmup_time ? Math.round(s.warmup_time / 60) : null // convert seconds to minutes if needed, usually stored as seconds in Intervals? Docs say integer. Let's assume seconds if consistent with other duration fields, but user prompt said "Warmup / Cooldown time in minutes". Let's check typical usage. Intervals usually uses seconds for durations. If user sees "10" it might be minutes in UI but seconds in API? Let's check API docs or assume seconds and convert to minutes for our DB if our DB expects minutes.
    // User prompt: "Warmup / Cooldown time in minutes".
    // Intervals API: "warmup_time: integer". Usually seconds.
    // Let's store as Minutes in our DB to match user request "Include fields for Warmup/Cooldown duration (minutes)".
    // So if API returns seconds (e.g. 600 for 10 min), we divide by 60.

    return {
      source: 'intervals',
      externalId: s.id?.toString(),
      types: s.types || [],
      ftp: currentFtp,
      indoorFtp: s.indoor_ftp || null,
      wPrime: s.w_prime || null,
      lthr: currentLthr,
      maxHr: currentMaxHr,
      hrZones: currentHrZones,
      powerZones: currentPowerZones,
      paceZones: currentPaceZones,
      thresholdPace: currentThresholdPace,

      // Extended Power
      eFtp: s.e_ftp || null, // Check if this field exists, user mentioned "eFTP 225". It might be computed.
      eWPrime: s.e_w_prime || null,
      pMax: s.p_max || null,
      ePMax: s.e_p_max || null,
      powerSpikeThreshold: s.power_spike_threshold || null,
      eftpMinDuration: s.ftp_est_min_secs || null,

      // Extended HR
      // restingHr: s.resting_hr || null, // If available per sport
      hrLoadType: s.hr_load_type || null,

      // General
      warmupTime: s.warmup_time ? Math.round(s.warmup_time / 60) : null,
      cooldownTime: s.cooldown_time ? Math.round(s.cooldown_time / 60) : null,
      loadPreference: s.load_order || null
    }
  })

  // A value the provider does not have is left out, so that saving it clears nothing
  const sportSettings = profiles.map(
    (profile: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(profile).filter(
          ([key, value]) =>
            key === 'types' ||
            (value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0))
        )
      ) as any
  )

  // Extract primary settings (Cycling/Ride preference)
  if (sportSettings.length > 0) {
    const cyclingSettings = sportSettings.find(
      (s: any) => s.types && (s.types.includes('Ride') || s.types.includes('VirtualRide'))
    )

    if (cyclingSettings) {
      ftp = cyclingSettings.ftp
      lthr = cyclingSettings.lthr
      maxHR = cyclingSettings.maxHr
      hrZones = cyclingSettings.hrZones
      powerZones = cyclingSettings.powerZones
    } else {
      // Fallback to first setting with FTP
      const firstWithFtp = sportSettings.find((s: any) => s.ftp)
      if (firstWithFtp) {
        ftp = firstWithFtp.ftp
        lthr = firstWithFtp.lthr
        maxHR = firstWithFtp.maxHr
        hrZones = firstWithFtp.hrZones
        powerZones = firstWithFtp.powerZones
      }
    }
  }

  // Calculate recent HRV average
  const recentHrvValues = wellnessData.map((d) => d.hrv).filter((v) => v != null)
  const avgRecentHRV =
    recentHrvValues.length > 0
      ? recentHrvValues.reduce((a, b) => a + b, 0) / recentHrvValues.length
      : null

  return {
    // Basic info
    name: athlete.name || null,
    email: athlete.email || null,
    sex:
      athlete.sex === 'M' || athlete.sex === 'Male'
        ? 'Male'
        : athlete.sex === 'F' || athlete.sex === 'Female'
          ? 'Female'
          : 'Other',
    dateOfBirth: athlete.icu_date_of_birth || null,
    age: calculateAge(athlete.icu_date_of_birth, athlete.timezone),
    location: {
      city: athlete.city || null,
      state: athlete.state || null,
      country: athlete.country || null
    },

    // Physical metrics
    weight: athlete.icu_weight || athlete.weight || null,
    restingHR: athlete.icu_resting_hr || null,

    // Performance metrics (from type settings)
    ftp,
    lthr,
    maxHR,
    hrZones,
    powerZones,

    // Recent wellness
    recentHRV: wellnessData.length > 0 ? wellnessData[0].hrv : null,
    avgRecentHRV: avgRecentHRV ? Math.round(avgRecentHRV * 10) / 10 : null,
    recentWeight: wellnessData.find((d) => d.weight)?.weight || null,
    recentReadiness: wellnessData.length > 0 ? wellnessData[0].readiness : null,

    // Preferences
    timezone: athlete.timezone || null,
    locale: athlete.locale || null,
    measurementPreference: athlete.measurement_preference || null,

    // Sport specific settings
    sportSettings
  }
}

export async function fetchIntervalsWellness(
  integration: Integration,
  startDate: Date,
  endDate: Date
): Promise<IntervalsWellness[]> {
  const athleteId = getIntervalsAthleteId(integration)

  const oldestStr = startDate.toISOString().split('T')[0]
  const newestStr = endDate.toISOString().split('T')[0]

  const url = new URL(`https://intervals.icu/api/v1/athlete/${athleteId}/wellness`)
  if (oldestStr) url.searchParams.set('oldest', oldestStr)
  if (newestStr) url.searchParams.set('newest', newestStr)

  const headers = getIntervalsHeaders(integration)

  console.log(`[Intervals Sync] Fetching wellness data from: ${url.toString()}`)

  const response = await fetchWithRetry(url.toString(), {
    headers
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error(
      `[Intervals Sync] ❌ Wellness API error ${response.status}: ${excerptUpstreamBody(errorText)}`
    )
    throwIfIntervalsAuthFailure(response.status, integration.id)
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  const data = await response.json()

  // Intervals returns an array of wellness objects.
  // Each has an 'id' field which is the date string 'YYYY-MM-DD'.
  return Array.isArray(data) ? data : []
}

/** Changes only the given fields of a day's wellness record. -1 clears a number. */
export async function updateIntervalsWellness(
  integration: Integration,
  date: string,
  values: Record<string, number>
): Promise<IntervalsWellness> {
  const athleteId = getIntervalsAthleteId(integration)
  const response = await fetchWithRetry(
    `https://intervals.icu/api/v1/athlete/${athleteId}/wellness/${date}`,
    {
      method: 'PUT',
      headers: { ...getIntervalsHeaders(integration), 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    }
  )

  if (!response.ok) {
    throwIfIntervalsAuthFailure(response.status, integration.id)
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

const MIN_VALID_ALTITUDE_METERS = -500
const MAX_VALID_ALTITUDE_METERS = 9000

function isPlausibleAltitudeSample(sample: number): boolean {
  return (
    Number.isFinite(sample) &&
    sample !== -500 &&
    sample >= MIN_VALID_ALTITUDE_METERS &&
    sample <= MAX_VALID_ALTITUDE_METERS
  )
}

export function hasInvalidIntervalsElevationMetadata(
  activity: Record<string, any> | null
): boolean {
  if (!activity || typeof activity !== 'object') return false
  const minAltitude = parseFiniteNumber(activity.min_altitude)
  const maxAltitude = parseFiniteNumber(activity.max_altitude)

  // Intervals/Garmin uses -500 as an invalid altitude sentinel.
  if (minAltitude === -500 || maxAltitude === -500) return true
  if (minAltitude !== null && !isPlausibleAltitudeSample(minAltitude)) return true
  if (maxAltitude !== null && !isPlausibleAltitudeSample(maxAltitude)) return true
  if (minAltitude !== null && maxAltitude !== null && maxAltitude < minAltitude) return true
  return false
}

export function computeElevationGainFromAltitudeStream(
  altitude: Array<number | null | undefined> | null | undefined
): number | null {
  if (!altitude || altitude.length < 2) return null

  const cleaned: number[] = []
  for (const sample of altitude) {
    if (typeof sample !== 'number' || !isPlausibleAltitudeSample(sample)) continue
    cleaned.push(sample)
  }

  if (cleaned.length < 2) return null

  let gain = 0
  for (let i = 1; i < cleaned.length; i++) {
    const delta = cleaned[i]! - cleaned[i - 1]!
    if (delta > 0) gain += delta
  }

  return Math.round(gain)
}

/**
 * Intervals.icu sends a number it could not work out, such as the speed of a recording without valid
 * samples, as the text "NaN" or "Infinity". It counts as missing.
 */
function withoutUnusableNumbers(activity: IntervalsActivity): IntervalsActivity {
  const unusable = Object.entries(activity).filter(
    ([key, value]) =>
      typeof value === 'string' &&
      /^(NaN|[+-]?Infinity)$/.test(value) &&
      key !== 'name' &&
      key !== 'description'
  )
  if (unusable.length === 0) return activity
  return { ...activity, ...Object.fromEntries(unusable.map(([key]) => [key, null])) }
}

export function normalizeIntervalsWorkout(
  received: IntervalsActivity,
  userId: string,
  athleteTimezone?: string
) {
  const activity = withoutUnusableNumbers(received)
  const moving_time = activity.moving_time || 0
  const elapsed_time = activity.elapsed_time || 0
  const duration = activity.duration || 0
  const durationSec = moving_time || elapsed_time || duration
  const hasInvalidElevationMetadata = hasInvalidIntervalsElevationMetadata(activity as any)
  const metadataElevationGain = parseFiniteNumber(activity.total_elevation_gain)

  return {
    userId,
    externalId: activity.id,
    source: 'intervals',
    // Prefer start_date (UTC ISO string) which is absolute.
    // Do NOT force to midnight for completed activities - we want the exact time.
    date: parseIntervalsActivityDate(activity, athleteTimezone) ?? new Date(NaN),
    title: activity.name || 'Unnamed Activity',
    description: activity.description || null,
    type: activity.type,
    durationSec: roundOptionalInt(durationSec) ?? 0,
    distanceMeters: activity.distance || null,
    // Guard against broken upstream altitude metadata (e.g. min/max altitude = -500 sentinel).
    elevationGain: !hasInvalidElevationMetadata ? roundOptionalInt(metadataElevationGain) : null,

    // Power metrics
    averageWatts: roundOptionalInt(activity.icu_average_watts || activity.average_watts || null),
    maxWatts: roundOptionalInt(
      activity.max_watts ||
        activity.icu_pm_p_max ||
        activity.icu_rolling_p_max ||
        activity.p_max ||
        null
    ),
    normalizedPower: roundOptionalInt(activity.normalized_power || null),
    weightedAvgWatts: roundOptionalInt(activity.icu_weighted_avg_watts || null),

    // Heart rate
    averageHr: roundOptionalInt(activity.average_heartrate || null),
    maxHr: roundOptionalInt(activity.max_heartrate || null),

    // Cadence
    averageCadence: roundOptionalInt(activity.average_cadence || null),
    maxCadence: roundOptionalInt(activity.max_cadence || null),

    // Speed
    averageSpeed: activity.average_speed || null,

    // Training load
    tss: readIntervalsLoad(activity, 'tss') || null,
    trainingLoad: readIntervalsLoad(activity, 'icu_training_load') || null,
    hrLoad: readIntervalsLoad(activity, 'icu_hrss') || null,

    // FIX: Normalize intensity to 0-1 scale
    intensity: (() => {
      let val = activity.icu_intensity || activity.intensity || null
      if (val !== null && val > 5) {
        val = val / 100
      }
      return val ? Math.round(val * 10000) / 10000 : null
    })(),

    kilojoules: activity.icu_joules ? roundOptionalInt(activity.icu_joules / 1000) : null,
    trimp: roundOptionalInt(readIntervalsLoad(activity, 'trimp') || null),

    // Performance metrics
    ftp: roundOptionalInt(activity.icu_ftp || null),
    variabilityIndex: activity.icu_variability_index || null,
    powerHrRatio: activity.icu_power_hr || null,
    efficiencyFactor: activity.icu_efficiency_factor || null,
    decoupling: activity.decoupling || null,
    polarizationIndex: activity.polarization_index || null,

    // Training status
    ctl: readIntervalsFitness(activity.icu_ctl) || null,
    atl: readIntervalsFitness(activity.icu_atl) || null,

    // Subjective metrics
    rpe: roundOptionalInt(activity.perceived_exertion || activity.icu_rpe || null),
    sessionRpe: roundOptionalInt(activity.session_rpe || null),
    // Intervals uses 1 (Strong) to 5 (Weak). We standardize to 1 (Weak) to 5 (Strong).
    feel: activity.feel ? roundOptionalInt(6 - activity.feel) : null,

    // Environmental
    avgTemp: activity.average_temp || null,
    trainer: activity.trainer || null,

    // Balance
    lrBalance: activity.avg_lr_balance || null,

    // Energy & Time
    calories: roundOptionalInt(activity.calories || null),
    elapsedTimeSec: roundOptionalInt(activity.elapsed_time || null),

    // Device & Metadata
    deviceName: activity.device_name || activity.deviceName || null,
    commute: false, // Intervals.icu doesn't track commute flag
    isPrivate: false, // Intervals.icu doesn't provide privacy flag
    gearId: null, // Intervals.icu doesn't provide gear info
    tags: mergeWorkoutTags([], { incomingIntervalsTags: activity.tags }),

    // Store raw data
    rawJson: activity
  }
}

/** The fields of an activity that each value of `normalizeIntervalsWorkout` is read from. */
const WORKOUT_VALUE_SOURCES: Record<string, string[]> = {
  title: ['name'],
  description: ['description'],
  type: ['type'],
  durationSec: ['moving_time', 'elapsed_time', 'duration'],
  distanceMeters: ['distance'],
  elevationGain: ['total_elevation_gain'],
  averageWatts: ['icu_average_watts', 'average_watts'],
  maxWatts: ['max_watts', 'icu_pm_p_max', 'icu_rolling_p_max', 'p_max'],
  normalizedPower: ['normalized_power'],
  weightedAvgWatts: ['icu_weighted_avg_watts'],
  averageHr: ['average_heartrate'],
  maxHr: ['max_heartrate'],
  averageCadence: ['average_cadence'],
  maxCadence: ['max_cadence'],
  averageSpeed: ['average_speed'],
  // A new load clears the stored TSS, which is then calculated from that load.
  tss: ['tss', 'icu_training_load'],
  trainingLoad: ['icu_training_load'],
  hrLoad: ['icu_hrss'],
  intensity: ['icu_intensity', 'intensity'],
  kilojoules: ['icu_joules'],
  trimp: ['trimp'],
  ftp: ['icu_ftp'],
  variabilityIndex: ['icu_variability_index'],
  powerHrRatio: ['icu_power_hr'],
  efficiencyFactor: ['icu_efficiency_factor'],
  decoupling: ['decoupling'],
  polarizationIndex: ['polarization_index'],
  ctl: ['icu_ctl'],
  atl: ['icu_atl'],
  rpe: ['perceived_exertion', 'icu_rpe'],
  sessionRpe: ['session_rpe'],
  feel: ['feel'],
  avgTemp: ['average_temp'],
  trainer: ['trainer'],
  lrBalance: ['avg_lr_balance'],
  calories: ['calories'],
  elapsedTimeSec: ['elapsed_time'],
  deviceName: ['device_name', 'deviceName']
}

/** Athletes can also enter these in Coach Watts, so an empty value does not clear them. */
const SUBJECTIVE_WORKOUT_VALUES = new Set(['rpe', 'sessionRpe', 'feel'])

/** The changes an activity makes to a stored workout: only what Intervals.icu sent. */
export function buildIntervalsWorkoutUpdate(
  received: IntervalsActivity,
  userId: string,
  existing: { tags?: string[] | null; rawJson?: unknown },
  athleteTimezone?: string
) {
  const activity = withoutUnusableNumbers(received)
  // A partial update is read together with the stored fields, so that the better source wins.
  const rawJson = { ...((existing.rawJson as object | null) ?? {}), ...activity }
  const normalized = normalizeIntervalsWorkout(rawJson, userId, athleteTimezone)
  const values = Object.entries(normalized).filter(([key]) =>
    WORKOUT_VALUE_SOURCES[key]?.some((field) =>
      SUBJECTIVE_WORKOUT_VALUES.has(key) ? activity[field] != null : activity[field] !== undefined
    )
  )
  return {
    ...(Object.fromEntries(values) as Partial<typeof normalized>),
    date: normalized.date,
    tags: mergeWorkoutTags(existing.tags, { incomingIntervalsTags: activity.tags }),
    rawJson
  }
}

/** The heading and the notes of a block come right before its exercises; other quotes are the athlete's. */
function isExerciseBlock(lines: string[], heading: number): boolean {
  const next = lines.slice(heading).find((line) => line.trim() && !line.trim().startsWith('>'))
  return /^-\s+\*\*(.+)\*\*$/.test(next?.trim() ?? '')
}

export function cleanIntervalsDescription(description: string): string {
  if (!description) return ''

  // 1. Remove CoachWatts signature
  let cleanDesc = description
    .replace(/\n\n\[CoachWatts\]/g, '')
    .replace(/\[CoachWatts\]/g, '')
    .trim()

  // 2. Attempt to separate user description from workout definition
  // We look for the start of the workout definition.
  const lines = cleanDesc.split('\n')
  let splitIndex = -1

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim()
    if (!line) continue

    // Heuristics for Intervals.icu workout text start
    if (
      /^(Warmup|Cooldown|Main Set)$/i.test(line) || // Section headers
      /^(\d+x|(- )?\d+(m|s|h)\s+\d+)/.test(line) || // Steps (Nx, 10m 50%, - Step 10m...)
      /^-\s+\*\*(.+)\*\*$/.test(line) || // Gym Exercises (- **Name**)
      (/^> (Superset|Circuit|Block)(:|$)/.test(line) && isExerciseBlock(lines, i))
    ) {
      splitIndex = i
      break
    }
  }

  if (splitIndex !== -1) {
    cleanDesc = lines.slice(0, splitIndex).join('\n').trim()
  }

  return cleanDesc
}

/** A pace target as a share of the threshold pace; null when that is not known. */
function paceShareOfThreshold(pace: any, profile?: ZoneProfileSnapshot['pace']): number | null {
  const units = String(pace?.units || '')
    .trim()
    .toLowerCase()
  const value = getTargetMidpoint(pace)
  if (value === null) return null
  if (units === 'pace' || units.includes('%')) return value > 3 ? value / 100 : value
  const bounds = units.includes('zone') ? zoneTargetBounds(pace, profile?.ranges) : null
  const speed = bounds ? (bounds.low + bounds.high) / 2 : paceToMps(value, units)
  return speed && profile?.thresholdMps ? speed / profile.thresholdMps : null
}

/** Whether a step with only a pace target is a rest: its text says so, or the pace is very slow. */
function isPacedRest(step: any, profile?: ZoneProfileSnapshot['pace']): boolean {
  if (/\b(rest|recover(y|ies)?)\b/i.test(`${step.name || ''} ${step.intensity || ''}`)) return true
  const share = paceShareOfThreshold(step.pace, profile)
  return share !== null && share < 0.6
}

function normalizeWorkoutSteps(steps: any[], paceProfile?: ZoneProfileSnapshot['pace']): any[] {
  if (!Array.isArray(steps)) return []

  return steps.map((step: any) => {
    const repairMalformedAbsolutePaceTarget = (target: any) => {
      if (!target || typeof target !== 'object') return target

      const units = String(target.units || '')
        .trim()
        .toLowerCase()
      if (units !== '%pace' && units !== 'percentpace') return target

      const toMinutesPerKm = (value: number): number | null => {
        if (!Number.isFinite(value) || value <= 0) return null
        if (value > 150) return Number((value / 60).toFixed(2))
        if (value > 2 && value <= 20) return Number(value.toFixed(2))
        return null
      }

      if (target.range) {
        const start = toMinutesPerKm(Number(target.range.start))
        const end = toMinutesPerKm(Number(target.range.end))
        if (start !== null && end !== null) {
          return {
            ...target,
            range: { start, end },
            units: '/km'
          }
        }
        return target
      }

      if (typeof target.value === 'number') {
        const nextValue = toMinutesPerKm(target.value)
        if (nextValue !== null) {
          return {
            ...target,
            value: nextValue,
            units: '/km'
          }
        }
      }

      return target
    }

    const normalizeTarget = (target: any) => {
      if (target === null || target === undefined) return null

      if (Array.isArray(target)) {
        if (target.length >= 2) {
          return { range: { start: Number(target[0]) || 0, end: Number(target[1]) || 0 } }
        }
        if (target.length === 1) {
          return { value: Number(target[0]) || 0 }
        }
        return null
      }

      if (typeof target === 'number') {
        return { value: target }
      }

      if (typeof target === 'object') {
        if (target.range && typeof target.range === 'object') {
          return {
            range: {
              start: Number(target.range.start) || 0,
              end: Number(target.range.end) || 0
            },
            units: target.units,
            ...(typeof target.ramp === 'boolean' && { ramp: target.ramp })
          }
        }
        if (target.start !== undefined && target.end !== undefined) {
          return {
            range: {
              start: Number(target.start) || 0,
              end: Number(target.end) || 0
            },
            units: target.units,
            ...(typeof target.ramp === 'boolean' && { ramp: target.ramp })
          }
        }
        if (target.value !== undefined) {
          return { value: Number(target.value) || 0, units: target.units }
        }
      }

      return null
    }

    // 1. Recurse for nested steps (repeats)
    if (step.steps && Array.isArray(step.steps)) {
      step.steps = normalizeWorkoutSteps(step.steps, paceProfile)
    }

    // Map legacy/short field names
    if (step.hr && !step.heartRate) {
      step.heartRate = step.hr
      delete step.hr
    }

    // Duration
    if (step.duration !== undefined && step.durationSeconds === undefined) {
      step.durationSeconds = step.duration
    }
    if (step.durationSeconds !== undefined && step.duration === undefined) {
      step.duration = step.durationSeconds
    }

    // Intervals.icu gives a distance only to the steps planned by it, next to their estimated time.
    if (Number(step.distance) > 0 && Number(step.duration) > 0 && !step.steps?.length) {
      step.prescribedBy = 'distance'
    }

    // Normalize common Intervals target formats (arrays, numbers, start/end objects)
    step.power = normalizeTarget(step.power) || step.power
    step.heartRate = normalizeTarget(step.heartRate) || step.heartRate
    step.pace = normalizeTarget(step.pace) || step.pace
    step.pace = repairMalformedAbsolutePaceTarget(step.pace)

    // Power
    if (step.power) {
      // Structure: start/end -> range
      if (step.power.start !== undefined && step.power.end !== undefined && !step.power.range) {
        step.power.range = {
          start: step.power.start,
          end: step.power.end
        }
        delete step.power.start
        delete step.power.end
      }

      // Scale: % -> Ratio (e.g. 90 -> 0.90)
      // Heuristic: if units contain % OR value is > 5 (assuming nobody targets > 500% FTP often without units)
      // Note: Absolute watts (e.g. 200) usually don't have units='%', so we skip if units='watts'
      const units = step.power.units || ''
      const isPercent =
        units.includes('%') || (!units && (step.power.value > 5 || step.power.range?.start > 5))

      if (isPercent) {
        const { range, value } = step.power
        const highest = range ? Math.max(range.start, range.end) : value
        if (highest > 3 && highest <= 300) {
          if (range) {
            range.start /= 100
            range.end /= 100
          } else {
            step.power.value /= 100
          }
        }
      }
    }

    // Heart Rate
    if (step.heartRate) {
      // Structure: start/end -> range
      if (
        step.heartRate.start !== undefined &&
        step.heartRate.end !== undefined &&
        !step.heartRate.range
      ) {
        step.heartRate.range = {
          start: step.heartRate.start,
          end: step.heartRate.end
        }
        delete step.heartRate.start
        delete step.heartRate.end
      }

      step.heartRate = withPlausibleHeartRateUnit(step.heartRate, step.type)

      // Scale: % -> Ratio
      const units = String(step.heartRate.units || '').trim()
      const normalizedUnits = units.toLowerCase()
      const isPercent =
        units.includes('%') ||
        normalizedUnits === 'lthr' ||
        isMaxHeartRateUnit(units) ||
        (!units && (step.heartRate.value > 5 || step.heartRate.range?.start > 5))

      if (isPercent) {
        if (step.heartRate.value !== undefined && step.heartRate.value > 2)
          step.heartRate.value /= 100

        if (step.heartRate.range) {
          if (step.heartRate.range.start !== undefined && step.heartRate.range.start > 2)
            step.heartRate.range.start /= 100

          if (step.heartRate.range.end !== undefined && step.heartRate.range.end > 2)
            step.heartRate.range.end /= 100
        }
      }
    }

    // Cadence
    // Intervals often returns { value: 90, units: 'rpm' } or { start: 80, end: 90, units: 'rpm' }
    if (step.cadence && typeof step.cadence === 'object') {
      const { start, end } = step.cadence.range ?? step.cadence
      if (Number(start) > 0 && Number(end) > 0) {
        step.cadenceRange = { start: Number(start), end: Number(end) }
        step.cadence = Math.round((Number(start) + Number(end)) / 2)
      } else if (step.cadence.value !== undefined) {
        step.cadence = step.cadence.value
      } else {
        // Fallback: If we can't parse it, better to delete it than crash UI with object
        delete step.cadence
      }
    }

    // Name (Intervals uses 'text' for the step description/name)
    if (!step.name && step.text) {
      step.name = step.text
    }

    // Type (Intervals uses boolean flags or implicit types)
    if (!step.type) {
      if (step.warmup) {
        step.type = 'Warmup'
      } else if (step.cooldown) {
        step.type = 'Cooldown'
      } else {
        // Heuristic: Low intensity (< 60%) is likely Rest/Recovery
        // Check power first, then HR, then pace
        let intensity = 0

        if (step.power?.value) intensity = step.power.value
        else if (step.power?.range) intensity = (step.power.range.start + step.power.range.end) / 2
        else if (step.heartRate?.value) intensity = step.heartRate.value
        else if (step.heartRate?.range)
          intensity = (step.heartRate.range.start + step.heartRate.range.end) / 2

        // If we have nested steps, assume it's Active (container) unless explicitly Rest
        if (step.steps && step.steps.length > 0) {
          step.type = 'Active'
        } else if (!intensity && Number(getTargetMidpoint(step.pace)) > 0) {
          step.type = isPacedRest(step, paceProfile) ? 'Rest' : 'Active'
        } else {
          step.type = intensity < 0.6 ? 'Rest' : 'Active'
        }
      }
    }

    return step
  })
}

export function normalizeIntervalsPlannedWorkout(
  event: IntervalsPlannedWorkout,
  userId: string,
  zoneProfileSnapshot?: ZoneProfileSnapshot
) {
  // Intervals.icu sometimes uses different field names for planned metrics depending on the source/type
  const durationSec = event.duration ?? event.moving_time ?? event.workout_doc?.duration ?? null
  const tss = event.tss ?? event.icu_training_load ?? null

  // FIX: Prioritize icu_intensity and normalize to 0-1 scale
  // event.work is Joules, which shouldn't be mapped to intensity
  let workIntensity = event.icu_intensity ?? null

  // If intensity is > 5, assume it's a percentage (e.g. 75 for 0.75)
  if (workIntensity !== null && workIntensity > 5) {
    workIntensity = workIntensity / 100
  }

  const distance = event.distance ?? event.icu_distance ?? null

  // Structured workout data
  let structuredWorkout = structuredClone(
    event.workout_doc ?? (event.steps ? { steps: event.steps } : undefined)
  )

  // Normalize steps recursively
  if (structuredWorkout && Array.isArray(structuredWorkout.steps)) {
    structuredWorkout.steps = normalizeWorkoutSteps(
      structuredWorkout.steps,
      zoneProfileSnapshot?.pace
    )
  }
  if (event.type === 'Swim' && structuredWorkout) {
    normalizeSwimStructure(structuredWorkout)
  }

  if (
    event.type === 'Swim' &&
    event.description &&
    shouldReparseSwimDescription(structuredWorkout, event.description)
  ) {
    const reparsedStructure = {
      ...(structuredWorkout || {}),
      steps: WorkoutParser.parseIntervalsICU(event.description, { workoutType: 'Swim' })
    } as any
    normalizeSwimStructure(reparsedStructure)

    const reparsedStats = getSwimStructureStats(reparsedStructure)
    const currentStats = getSwimStructureStats(structuredWorkout)
    if (
      reparsedStats.leafDistanceSteps > currentStats.leafDistanceSteps ||
      (reparsedStats.totalLeafDistance > 0 && currentStats.totalLeafDistance === 0)
    ) {
      structuredWorkout = reparsedStructure
    }
  }
  // Detect CoachWatts management
  const isCoachWatts = event.description?.includes('[CoachWatts]')

  // Clean description to avoid appending loop
  let description = event.description || null
  if (description) {
    // Only clean if it looks like a structured workout or has our signature
    if (structuredWorkout || isCoachWatts) {
      description = cleanIntervalsDescription(description)
    }

    if (description === '') {
      description = null
    }
  }

  // RECOVERY LOGIC: Parse Exercises from Description
  // If this is a Gym workout and we have no valid structure (or just junk Rest steps from Intervals),
  // try to recover the exercises from the description text.
  const isGym = event.type === 'WeightTraining' || event.type === 'Gym'
  const steps = structuredWorkout?.steps || []
  // Intervals auto-parsing often creates steps named 'Rest:' with type 'Rest'.
  const hasJunkSteps =
    steps.length > 0 &&
    steps.every(
      (s: any) =>
        s.type === 'Rest' ||
        s.text?.startsWith('Rest:') ||
        s.name?.startsWith('Rest:') ||
        s.name === 'Rest'
    )

  if (isGym && (hasJunkSteps || !steps.length) && event.description) {
    const parsedExercises = WorkoutConverter.parseIntervalsGymDescription(event.description || '')
    if (parsedExercises.length > 0) {
      if (!structuredWorkout) {
        // We can't assign to const, so we'll attach it to the result object directly later
        // or we can mutate the structuredWorkout object if it exists (it might be null)
      } else {
        structuredWorkout.exercises = parsedExercises
        // Clear junk steps if we found valid exercises
        if (hasJunkSteps) {
          structuredWorkout.steps = []
        }
      }
    }
  }

  const localDatePart = event.start_date_local?.split('T')[0] || event.start_date_local

  const canonicalStructure = structuredWorkout
    ? adaptStructuredWorkout(structuredWorkout, {
        source: 'INTERVALS_IMPORT',
        zoneProfileSnapshot: zoneProfileSnapshot || createZoneProfileSnapshot({})
      })
    : undefined
  if (canonicalStructure && durationSec) {
    ;(canonicalStructure as { duration?: number }).duration = Math.round(durationSec)
  }
  const result = {
    userId,
    externalId: String(event.id), // Convert to string
    // Planned workouts from Intervals use local calendar semantics, so we must keep the
    // YYYY-MM-DD portion directly instead of round-tripping through Date parsing.
    date: new Date(`${localDatePart}T00:00:00Z`),
    title: event.name || 'Unnamed Event',
    description: description,
    type: event.type || null,
    category: event.category || 'WORKOUT',
    startTime: (() => {
      if (event.start_date_local && event.start_date_local.includes('T')) {
        const timePart = event.start_date_local.split('T')[1]
        if (timePart && timePart.length >= 5) {
          return timePart.substring(0, 5)
        }
      }
      return null
    })(),
    durationSec: durationSec ? Math.round(durationSec) : null,
    distanceMeters: distance ? Math.round(distance) : null,
    // A 0 is a planned load too; without one, forecasts estimate it.
    tss: tss !== null ? Math.round(tss * 10) / 10 : null,
    workIntensity: workIntensity ? Math.round(workIntensity * 100) / 100 : null,
    structuredWorkout: canonicalStructure,
    completed: false,
    managedBy: isCoachWatts ? 'COACH_WATTS' : 'USER',
    rawJson: event
  }

  // If structuredWorkout was null but we parsed exercises, we need to attach it now
  if (!structuredWorkout && isGym && event.description) {
    const parsedExercises = WorkoutConverter.parseIntervalsGymDescription(event.description || '')
    if (parsedExercises.length > 0) {
      result.structuredWorkout = adaptStructuredWorkout(
        { exercises: parsedExercises, steps: [] },
        {
          source: 'INTERVALS_IMPORT',
          zoneProfileSnapshot: zoneProfileSnapshot || createZoneProfileSnapshot({})
        }
      )
    }
  }

  return result
}

function mapIntervalsMood(val: number | undefined | null): number | null {
  if (!val) return null
  // Intervals: 1=Great, 2=Good, 3=OK, 4=Grumpy
  // Coach Watts (1-10): 10=Great, 1=Grumpy
  const map: Record<number, number> = { 1: 10, 2: 7, 3: 4, 4: 1 }
  return map[val] || null
}

function mapIntervalsSoreness(val: number | undefined | null): number | null {
  if (!val) return null
  // Intervals: 1=Low, 2=Avg, 3=High, 4=Extreme
  // Coach Watts (1-10): 10=Extreme (High Soreness)
  const map: Record<number, number> = { 1: 1, 2: 4, 3: 7, 4: 10 }
  return map[val] || null
}

function mapIntervalsFatigue(val: number | undefined | null): number | null {
  if (!val) return null
  // Intervals: 1=Low, 2=Avg, 3=High, 4=Extreme
  // Coach Watts (1-10): 10=Extreme (High Fatigue)
  const map: Record<number, number> = { 1: 1, 2: 4, 3: 7, 4: 10 }
  return map[val] || null
}

function mapIntervalsStress(val: number | undefined | null): number | null {
  if (!val) return null
  // Intervals: 1=Low, 2=Avg, 3=High, 4=Extreme
  // Coach Watts (1-10): 10=Extreme (High Stress)
  const map: Record<number, number> = { 1: 1, 2: 4, 3: 7, 4: 10 }
  return map[val] || null
}

function mapIntervalsSleepQuality(val: number | undefined | null): number | null {
  if (!val) return null
  // Intervals: 1=Great, 2=Good, 3=Avg, 4=Poor
  // Coach Watts (1-10): 10=Great, 1=Poor
  const map: Record<number, number> = { 1: 10, 2: 7, 3: 4, 4: 1 }
  return map[val] || null
}

function mapIntervalsMotivation(val: number | undefined | null): number | null {
  if (!val) return null
  // Intervals: 1=Extreme (High), 2=High, 3=Avg, 4=Low
  // Coach Watts (1-10): 10=High, 1=Low
  const map: Record<number, number> = { 1: 10, 2: 7, 3: 4, 4: 1 }
  return map[val] || null
}

/**
 * Whether a readiness is a percentage. Sources out of 10, such as HRV4Training with 7.6, arrive the
 * same way, also next to a source of percentages. So a small value is only one if it is whole and
 * most others are percentages. Choosing percentages doesn't change that: athletes who did may still
 * have a source out of 10.
 */
function isPercentReadiness(value: number, history: number[]) {
  if (value > 10) return true
  const small = history.filter((other) => other > 0 && other <= 10)
  if ([value, ...small].some((other) => !Number.isInteger(other))) return false
  return history.filter((other) => other > 10).length > small.length
}

export function normalizeIntervalsWellness(
  wellness: IntervalsWellness,
  userId: string,
  date: Date,
  /** The athlete's choice; undefined when they never made one */
  readinessScale?: string,
  sleepScoreScale: string = 'STANDARD',
  options?: {
    historicalRawReadiness?: number[]
  }
) {
  let readiness = wellness.readiness || null
  const isPercentScale = !readinessScale || readinessScale === 'STANDARD'
  if (isPercentScale && wellness.readiness === 0) readiness = 0

  // Normalize Readiness based on user preference
  if (readiness !== null) {
    if (readinessScale === 'POLAR') {
      // Map 1-6 scale to 1-10
      readiness = Math.round((readiness / 6) * 10)
      readiness = Math.max(1, Math.min(10, readiness))
    } else if (readinessScale === 'TEN_POINT') {
      // Already 1-10, ensure it's capped
      if (readiness > 10) readiness = Math.round(readiness / 10)
      readiness = Math.max(1, Math.min(10, readiness))
    } else if (readinessScale === 'HRV4TRAINING') {
      // HRV4Training uses absolute values (e.g., 6.8-8.0)
      // Normalize to 0-100 based on historical distribution if provided
      const history = options?.historicalRawReadiness || []
      const allValues = [...history, readiness].filter((v) => v !== null && v !== undefined)

      if (allValues.length >= 3) {
        const min = Math.min(...allValues)
        const max = Math.max(...allValues)
        const range = max - min

        if (range > 0) {
          // Normalize to 1-100 range
          readiness = Math.round(((readiness - min) / range) * 99) + 1
        } else {
          // If no range, default to middle (50)
          readiness = 50
        }
      } else {
        // A raw value such as 7.6 is neither out of 10 nor a percentage, so without a range to
        // compare it with the readiness is unknown. The raw data keeps it for the range.
        readiness = readiness > 10 ? Math.round(readiness) : null
      }
      // Clamping for HRV4Training is 1-100
      if (readiness !== null) readiness = Math.max(1, Math.min(100, readiness))
    } else {
      // STANDARD (0-100)
      const isPercent = isPercentReadiness(readiness, options?.historicalRawReadiness || [])
      if (isPercent) readiness = Math.round(readiness / 10)
      readiness = Math.max(0, Math.min(10, readiness))
    }
  }

  let sleepScore = wellness.sleepScore || null

  // Normalize Sleep Score based on user preference
  if (sleepScore !== null) {
    if (sleepScoreScale === 'TEN_POINT') {
      // Map 1-10 to 0-100
      sleepScore = Math.round(sleepScore * 10)
    } else if (sleepScoreScale === 'POLAR') {
      // Polar Sleep Charge? Or just 1-10 like readiness?
      // Assuming user wants 0-100 output from a 1-6 input if they select POLAR?
      // Let's implement generic small-scale handling if needed, but for now stick to request.
      // If the user selected POLAR for sleep, they likely have a 1-6 or similar small scale.
      // Map 1-6 to 0-100?
      // 1 => 16, 6 => 100
      sleepScore = Math.round((sleepScore / 6) * 100)
    } else {
      // STANDARD (0-100)
      // Ensure it is 0-100.
      // If we receive a small number like 8 (and it's actually 8/100?), we keep it.
      // But if user meant 8/10, they should use TEN_POINT.
    }

    // Safety clamp
    sleepScore = Math.max(0, Math.min(100, sleepScore))
  }

  return {
    userId,
    date,

    // HRV
    hrv: wellness.hrv || null,
    hrvSdnn: wellness.hrvSDNN || null,

    // Heart rate
    restingHr: wellness.restingHR || null,
    avgSleepingHr: wellness.avgSleepingHR || null,

    // Sleep
    sleepSecs: wellness.sleepSecs || null,
    sleepHours: wellness.sleepSecs ? Math.round((wellness.sleepSecs / 3600) * 10) / 10 : null,
    sleepScore: sleepScore,
    sleepQuality: mapIntervalsSleepQuality(wellness.sleepQuality),

    // Recovery
    readiness: readiness,
    // HRV4Training readiness is a percentage by now, the others are out of 10.
    recoveryScore: readiness && (readinessScale === 'HRV4TRAINING' ? readiness : readiness * 10),

    // Subjective
    soreness: mapIntervalsSoreness(wellness.soreness),
    fatigue: mapIntervalsFatigue(wellness.fatigue),
    stress: mapIntervalsStress(wellness.stress),
    mood: mapIntervalsMood(wellness.mood),
    motivation: mapIntervalsMotivation(wellness.motivation),

    // Physical
    weight: wellness.weight ? roundToTwoDecimals(wellness.weight) : null,
    bodyFat: wellness.bodyFat || null,
    abdomen: wellness.abdomen || null,
    vo2max: wellness.vo2max || null,
    spO2: wellness.spO2 || null,

    // Vitals
    systolic: wellness.systolic || null,
    diastolic: wellness.diastolic || null,
    respiration: wellness.respiration || null,
    bloodGlucose: wellness.bloodGlucose || null,
    lactate: wellness.lactate || null,

    // Hydration & Health
    hydration: wellness.hydration ? String(wellness.hydration) : null,
    hydrationVolume: wellness.hydrationVolume || null,
    injury: wellness.injury ? String(wellness.injury) : null,

    // Cycle
    menstrualPhase: wellness.menstrualPhase ? String(wellness.menstrualPhase) : null,

    // Training load
    ctl: readIntervalsFitness(wellness.ctl) || null,
    atl: readIntervalsFitness(wellness.atl) || null,

    // Notes
    comments: wellness.comments || null,

    // Tags & Extra
    tags: Array.isArray(wellness.tags) ? wellness.tags.join(', ') : wellness.tags || null,

    // Raw data
    rawJson: wellness
  }
}

function hasGpsPoints(data: unknown) {
  return (
    Array.isArray(data) &&
    data.some((point) => Array.isArray(point) && point[0] != null && point[1] != null)
  )
}

function pairGpsSamples(lat: number[], lon: number[]) {
  return lat.map((value, i): [number, number] | null =>
    value != null && lon[i] != null ? [value, lon[i]!] : null
  )
}

interface IntervalsStream {
  type: string
  data: number[] | Array<[number, number] | null> | boolean[]
}

/**
 * Fetch time-series stream data for an Intervals.icu activity
 * Returns data arrays for various metrics like HR, power, cadence, altitude, etc.
 */
export async function fetchIntervalsActivityStreams(
  integration: Integration,
  activityId: string
): Promise<Record<string, IntervalsStream>> {
  const athleteId = getIntervalsAthleteId(integration)
  const headers = getIntervalsHeaders(integration)

  const url = `https://intervals.icu/api/v1/activity/${activityId}/streams`

  const response = await fetchWithRetry(url, {
    headers
  })

  if (!response.ok) {
    if (response.status === 404) {
      // Activity doesn't have stream data
      return {}
    }
    throw new Error(`Intervals API error: ${response.status} ${response.statusText}`)
  }

  const data = await response.json()
  const streams: Record<string, IntervalsStream> = {}

  // Intervals.icu returns an array of objects: [{type: 'time', data: []}, {type: 'watts', data: []}, ...]
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item.type && item.data) {
        // Special handling for latlng
        if (item.type === 'latlng') {
          if (hasGpsPoints(item.data)) streams.latlng = { type: 'latlng', data: item.data }
        } else {
          streams[item.type] = { type: item.type, data: item.data }
        }
      }
    }

    // Check if we need to reconstruct latlng from lat and lon streams
    if (!streams.latlng && streams.lat && streams.lon) {
      const lat = streams.lat.data as number[]
      const lon = streams.lon.data as number[]
      const latlng = pairGpsSamples(lat, lon)
      streams.latlng = { type: 'latlng', data: latlng }
    }

    // Map velocity_smooth to velocity if velocity is missing
    if (!streams.velocity && streams.velocity_smooth) {
      streams.velocity = { type: 'velocity', data: streams.velocity_smooth.data as number[] }
    }

    // Map fixed_altitude to altitude if altitude is missing
    if (!streams.altitude && streams.fixed_altitude) {
      streams.altitude = { type: 'altitude', data: streams.fixed_altitude.data as number[] }
    }
  }
  // Fallback for object format if it ever exists
  else if (typeof data === 'object' && data !== null) {
    if (data.time) streams.time = { type: 'time', data: data.time }
    if (data.distance) streams.distance = { type: 'distance', data: data.distance }
    if (data.velocity || data.velocity_smooth)
      streams.velocity = { type: 'velocity', data: data.velocity || data.velocity_smooth }
    if (data.heartrate || data.hr)
      streams.heartrate = { type: 'heartrate', data: data.heartrate || data.hr }
    if (data.cadence || data.cad)
      streams.cadence = { type: 'cadence', data: data.cadence || data.cad }
    if (data.watts) streams.watts = { type: 'watts', data: data.watts }
    if (data.altitude || data.alt)
      streams.altitude = { type: 'altitude', data: data.altitude || data.alt }
    if (hasGpsPoints(data.latlng)) {
      streams.latlng = { type: 'latlng', data: data.latlng }
    } else if (data.lat && data.lon) {
      const latlng = pairGpsSamples(data.lat, data.lon)
      streams.latlng = { type: 'latlng', data: latlng }
    }
    if (data.grade) streams.grade = { type: 'grade', data: data.grade }
    if (data.moving) streams.moving = { type: 'moving', data: data.moving }
  }

  // Fallback: If latlng is missing or invalid (scalars), try the /map endpoint
  // Intervals.icu sometimes separates high-res map data or provides it only via /map for certain activity types
  if (!hasGpsPoints(streams.latlng?.data)) {
    try {
      const mapUrl = `https://intervals.icu/api/v1/activity/${activityId}/map`
      // console.log(`[Intervals Sync] Fetching map fallback: ${mapUrl}`)
      const mapResponse = await fetchWithRetry(mapUrl, { headers })

      if (mapResponse.ok) {
        const mapData = await mapResponse.json()
        if (mapData && Array.isArray(mapData.latlngs) && mapData.latlngs.length > 0) {
          // console.log(`[Intervals Sync] Retrieved ${mapData.latlngs.length} map points from /map endpoint`)
          streams.latlng = { type: 'latlng', data: mapData.latlngs }
        }
      }
    } catch (error) {
      console.warn(`[Intervals Sync] Failed to fetch map fallback for ${activityId}:`, error)
    }
  }

  return streams
}

function convertIntervalsZones(
  zones: number[] | null,
  names: string[] | null,
  type: 'hr' | 'power' | 'pace',
  threshold?: number | null
): Array<{ min: number; max: number; name: string }> | null {
  if (!zones || zones.length === 0) return null

  const result = []
  let prevMax = 0

  for (let i = 0; i < zones.length; i++) {
    const rawValue = zones[i]
    if (typeof rawValue !== 'number') continue

    let max: number = rawValue
    const min: number = prevMax

    // Handle Power Percentages
    if (type === 'power') {
      if (!threshold) return null // Cannot calculate power zones without FTP

      // Calculate absolute watts from percentage
      // Intervals uses integer percentages (e.g. 55 for 55%)
      max = Math.round((rawValue / 100) * threshold)

      // If it's the last zone (often 999 or similar high number for "Max")
      // The calculation above will result in a very high watt number (e.g. 2000W+), which is fine.
    }

    if (type === 'pace') {
      if (!threshold || threshold <= 0) return null
      // Intervals.icu pace_zones are percentages of threshold_pace (m/s).
      max = Math.round((rawValue / 100) * threshold * 1000) / 1000
    }

    const name: string = (names && names[i]) || `Zone ${i + 1}`

    result.push({
      min,
      max,
      name
    })

    prevMax = max
  }

  return result
}
