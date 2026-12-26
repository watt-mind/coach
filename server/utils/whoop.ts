import { getUserLocalDate } from './date'
import { resolveWellnessDay } from './wellness-day'
import type { Integration } from '@prisma/client'
import { normalizeWhoopSport } from './activity-mapping'
import { IntegrationAuthError, IntegrationProviderError } from './integration-errors'
import { excerptUpstreamBody } from './upstream-error'
import { ensureCurrentToken, refreshRotatingToken } from './integration-token-refresh'

interface WhoopTokenResponse {
  access_token: string
  expires_in: number
  refresh_token: string
  scope: string
  token_type: string
}

/**
 * Refreshes an expired Whoop access token using the refresh token
 */
export async function refreshWhoopToken(integration: Integration): Promise<Integration> {
  const clientId = process.env.WHOOP_CLIENT_ID
  const clientSecret = process.env.WHOOP_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new Error('WHOOP credentials not configured')
  }

  return refreshRotatingToken(integration, async ({ id: integrationId, refreshToken }, signal) => {
    if (!refreshToken) {
      throw new IntegrationAuthError({
        provider: 'whoop',
        integrationId,
        code: 'AUTH_MISSING',
        message: 'No refresh token available for Whoop integration'
      })
    }

    console.log('Refreshing Whoop token for integration:', integrationId)

    const response = await fetch('https://api.prod.whoop.com/oauth/oauth2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        scope: 'offline'
      }).toString(),
      signal
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('Whoop token refresh failed:', excerptUpstreamBody(errorText))

      if (response.status === 400 || response.status === 401) {
        throw new IntegrationAuthError({
          provider: 'whoop',
          integrationId,
          statusCode: response.status,
          message: 'Whoop authorization expired or was revoked. Please reconnect Whoop.'
        })
      }

      if (response.status >= 500) {
        throw new IntegrationProviderError({
          provider: 'whoop',
          integrationId,
          statusCode: response.status,
          message: `Whoop token refresh unavailable: ${response.status} ${response.statusText}`
        })
      }

      throw new Error(`Failed to refresh Whoop token: ${response.status} ${response.statusText}`)
    }

    const tokenData: WhoopTokenResponse = await response.json()
    return {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: new Date(Date.now() + tokenData.expires_in * 1000)
    }
  })
}

/**
 * Checks if a token is expired or about to expire (within 5 minutes)
 */
function isTokenExpired(integration: Integration): boolean {
  if (!integration.expiresAt) {
    return false // If no expiry is set, assume it's valid
  }

  const now = new Date()
  const expiryWithBuffer = new Date(integration.expiresAt.getTime() - 5 * 60 * 1000) // 5 minutes buffer
  return now >= expiryWithBuffer
}

/**
 * Ensures the integration has a valid access token, refreshing if necessary
 */
async function ensureValidToken(integration: Integration): Promise<Integration> {
  return ensureCurrentToken(integration, isTokenExpired, refreshWhoopToken)
}

interface WhoopSleep {
  id: string
  created_at: string
  updated_at: string
  start: string
  end: string
  timezone_offset?: string
  score_state: string
  score?: {
    stage_summary: {
      total_in_bed_time_milli: number
      total_awake_time_milli: number
      total_light_sleep_time_milli: number
      total_slow_wave_sleep_time_milli: number
      total_rem_sleep_time_milli: number
    }
    sleep_performance_percentage?: number
    sleep_efficiency_percentage?: number
    respiratory_rate?: number
  }
  [key: string]: any
}

interface WhoopRecovery {
  cycle_id: number
  sleep_id: string // v2 uses UUID string
  user_id: number
  created_at: string
  updated_at: string
  score_state: string
  score?: {
    user_calibrating: boolean
    recovery_score: number
    resting_heart_rate: number
    hrv_rmssd_milli: number
    spo2_percentage?: number
    skin_temp_celsius?: number
  }
  [key: string]: any
}

interface WhoopRecoveryResponse {
  records: WhoopRecovery[]
  next_token?: string
}

interface WhoopUser {
  user_id: number
  email: string
  first_name: string
  last_name: string
}

export interface WhoopWorkout {
  id: string
  user_id: number
  created_at: string
  updated_at: string
  start: string
  end: string
  timezone_offset: string
  sport_id: number
  score_state: string
  score?: {
    strain: number
    average_heart_rate: number
    max_heart_rate: number
    kilojoule: number
    percent_recorded: number
    distance_meter: number
    altitude_gain_meter: number
    altitude_change_meter: number
    zone_durations: {
      zone_zero_milli: number
      zone_one_milli: number
      zone_two_milli: number
      zone_three_milli: number
      zone_four_milli: number
      zone_five_milli: number
    }
  }
  [key: string]: any
}

interface WhoopWorkoutResponse {
  records: WhoopWorkout[]
  next_token?: string
}

export async function fetchWhoopRecovery(
  integration: Integration,
  startDate: Date,
  endDate: Date
): Promise<WhoopRecovery[]> {
  // Ensure we have a valid token before making the request
  const validIntegration = await ensureValidToken(integration)

  const url = new URL('https://api.prod.whoop.com/developer/v2/recovery')
  url.searchParams.set('start', startDate.toISOString())
  url.searchParams.set('end', endDate.toISOString())
  url.searchParams.set('limit', '25')

  const allRecords: WhoopRecovery[] = []
  let nextToken: string | undefined

  do {
    if (nextToken) {
      url.searchParams.set('nextToken', nextToken)
    }

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${validIntegration.accessToken}`
      }
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('[Whoop] API Error:', {
        status: response.status,
        statusText: response.statusText,
        error: excerptUpstreamBody(errorText)
      })
      throw new Error(`Whoop API error: ${response.status} ${response.statusText}`)
    }

    const data: WhoopRecoveryResponse = await response.json()

    allRecords.push(...(data.records || []))
    nextToken = data.next_token
  } while (nextToken)

  return allRecords
}

/**
 * Fetches the workouts of a date range. When a page fails, `error` is set next to the workouts of
 * the pages before it. `denied` means that a valid token has no access to workouts.
 */
export async function fetchWhoopWorkouts(
  integration: Integration,
  startDate: Date,
  endDate: Date
): Promise<{ workouts: WhoopWorkout[]; denied?: boolean; error?: Error }> {
  // Ensure we have a valid token before making the request
  let validIntegration = await ensureValidToken(integration)
  let refreshed = false

  // Use V2 API for workouts
  const url = new URL('https://api.prod.whoop.com/developer/v2/activity/workout')
  url.searchParams.set('start', startDate.toISOString())
  url.searchParams.set('end', endDate.toISOString())
  url.searchParams.set('limit', '25')

  console.log('[Whoop] Fetching workout data:', {
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString()
  })

  const allWorkouts: WhoopWorkout[] = []
  let nextToken: string | undefined

  while (true) {
    if (nextToken) {
      url.searchParams.set('nextToken', nextToken)
    }

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${validIntegration.accessToken}`
      }
    })

    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && allWorkouts.length === 0) {
        // The refresh fails for a revoked authorization, so a denial after it is a missing scope.
        if (refreshed) {
          console.warn('[Whoop] No access to workouts (check scopes).')
          return { workouts: [], denied: true }
        }
        validIntegration = await refreshWhoopToken(validIntegration)
        refreshed = true
        continue
      }

      const errorText = await response.text()
      console.error('[Whoop] Workout API Error:', {
        status: response.status,
        statusText: response.statusText,
        error: excerptUpstreamBody(errorText)
      })
      return {
        workouts: allWorkouts,
        error: new IntegrationProviderError({
          provider: 'whoop',
          integrationId: integration.id,
          statusCode: response.status,
          message: `Whoop API error: ${response.status} ${response.statusText}`
        })
      }
    }

    const data: WhoopWorkoutResponse = await response.json()
    console.log(`[Whoop] Fetched ${data.records?.length || 0} workout records`)

    allWorkouts.push(...(data.records || []))
    nextToken = data.next_token
    if (!nextToken) return { workouts: allWorkouts }
  }
}

async function fetchWhoopResource<T>(
  integration: Integration,
  path: string,
  label: string
): Promise<T | null> {
  let validIntegration = await ensureValidToken(integration)
  let refreshed = false

  while (true) {
    const response = await fetch(`https://api.prod.whoop.com/developer/v2/${path}`, {
      headers: {
        Authorization: `Bearer ${validIntegration.accessToken}`
      }
    })

    if (response.status === 404) {
      return null
    }

    if (response.status === 401 && !refreshed) {
      validIntegration = await refreshWhoopToken(validIntegration)
      refreshed = true
      continue
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      console.error(`[Whoop] Failed to fetch ${label}:`, {
        status: response.status,
        statusText: response.statusText,
        error: excerptUpstreamBody(errorText)
      })
      throw new IntegrationProviderError({
        provider: 'whoop',
        integrationId: integration.id,
        statusCode: response.status,
        message: `Whoop API error fetching ${label}: ${response.status} ${response.statusText}`
      })
    }

    return (await response.json()) as T
  }
}

export async function fetchWhoopWorkout(
  integration: Integration,
  workoutId: string
): Promise<WhoopWorkout | null> {
  return fetchWhoopResource<WhoopWorkout>(
    integration,
    `activity/workout/${encodeURIComponent(workoutId)}`,
    `workout ${workoutId}`
  )
}

export async function fetchWhoopRecoveryWithSleep(
  integration: Integration,
  sleepId: string
): Promise<{ recovery: WhoopRecovery; sleep: WhoopSleep } | null> {
  // 1. Fetch the sleep to get the timestamp
  const sleep = await fetchWhoopSleep(integration, sleepId)
  if (!sleep) {
    console.error(`Could not find sleep ${sleepId} to fetch associated recovery`)
    return null
  }

  // 2. Define a search window around the sleep.
  // Sleep start time is a good anchor. Recovery is usually generated after sleep.
  const sleepDate = new Date(sleep.start)
  const startDate = new Date(sleepDate)
  startDate.setDate(startDate.getDate() - 1)
  const endDate = new Date(sleepDate)
  endDate.setDate(endDate.getDate() + 2)

  // 3. Fetch recoveries in range
  const recoveries = await fetchWhoopRecovery(integration, startDate, endDate)

  // 4. Find the one matching the sleepId
  const match = recoveries.find((r) => r.sleep_id === sleepId)
  return match ? { recovery: match, sleep } : null
}

export async function fetchWhoopRecoveryBySleepId(
  integration: Integration,
  sleepId: string
): Promise<WhoopRecovery | null> {
  const result = await fetchWhoopRecoveryWithSleep(integration, sleepId)
  return result?.recovery ?? null
}

export async function fetchWhoopSleep(
  integration: Integration,
  sleepId: string
): Promise<WhoopSleep | null> {
  return fetchWhoopResource<WhoopSleep>(
    integration,
    `activity/sleep/${encodeURIComponent(sleepId)}`,
    `sleep ${sleepId}`
  )
}

export async function fetchWhoopUser(tokenOrIntegration: string | Integration): Promise<WhoopUser> {
  let accessToken: string

  if (typeof tokenOrIntegration === 'string') {
    // Called with just an access token (e.g., during initial OAuth flow)
    accessToken = tokenOrIntegration
  } else {
    // Called with an integration object - ensure valid token
    const validIntegration = await ensureValidToken(tokenOrIntegration)
    accessToken = validIntegration.accessToken
  }

  const response = await fetch('https://api.prod.whoop.com/developer/v2/user/profile/basic', {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  })

  if (!response.ok) {
    throw new Error(`Whoop API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

/** Milliseconds of an offset such as `-05:00`, or null when there is none. */
function parseUtcOffset(offset?: string): number | null {
  if (offset === 'Z') return 0
  const match = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
  if (!match) return null
  const minutes = Number(match[2]) * 60 + Number(match[3])
  return (match[1] === '-' ? -minutes : minutes) * 60_000
}

export function normalizeWhoopRecovery(
  recovery: WhoopRecovery,
  userId: string,
  sleep?: WhoopSleep | null,
  timezone: string = 'UTC'
) {
  // Only process if recovery has a score (state is SCORED)
  if (!recovery.score || recovery.score_state !== 'SCORED') {
    console.log(
      `[Whoop] Skipping unscored recovery - state: ${recovery.score_state}, created_at: ${recovery.created_at}`
    )
    return null
  }

  // The athlete's local day on which the sleep behind the recovery ended
  const endedAt = new Date(sleep?.end || recovery.created_at)
  const offsetMs = parseUtcOffset(sleep?.timezone_offset)
  const dateOnly =
    offsetMs === null
      ? getUserLocalDate(timezone, endedAt)
      : getUserLocalDate('UTC', new Date(endedAt.getTime() + offsetMs))

  // Extract sleep data if available
  let sleepSecs = null
  let sleepHours = null
  let sleepScore = null

  if (sleep && sleep.score) {
    const totalSleepMilli =
      sleep.score.stage_summary.total_light_sleep_time_milli +
      sleep.score.stage_summary.total_slow_wave_sleep_time_milli +
      sleep.score.stage_summary.total_rem_sleep_time_milli

    sleepSecs = Math.round(totalSleepMilli / 1000)
    sleepHours = Math.round((sleepSecs / 3600) * 10) / 10
    sleepScore = sleep.score.sleep_performance_percentage
      ? Math.round(sleep.score.sleep_performance_percentage)
      : null
  }

  const result = {
    userId,
    date: dateOnly,
    hrv: recovery.score.hrv_rmssd_milli,
    hrvSdnn: null,
    restingHr: Math.round(recovery.score.resting_heart_rate),
    avgSleepingHr: null,
    sleepSecs,
    sleepHours,
    sleepScore,
    sleepQuality: null,
    readiness: null,
    recoveryScore: Math.round(recovery.score.recovery_score),
    soreness: null,
    fatigue: null,
    stress: null,
    mood: null,
    motivation: null,
    weight: null,
    spO2: recovery.score.spo2_percentage
      ? Math.round(recovery.score.spo2_percentage * 10) / 10
      : null,
    respiration: sleep?.score?.respiratory_rate || null,
    skinTemp: recovery.score.skin_temp_celsius || null,
    ctl: null,
    atl: null,
    comments: null,
    rawJson: { recovery, sleep }
  }

  return result
}

export function normalizeWhoopWorkout(workout: WhoopWorkout, userId: string) {
  if (!workout.score || workout.score_state !== 'SCORED') {
    return null
  }

  const type = normalizeWhoopSport(workout.sport_id)

  // Parse dates
  const startDate = new Date(workout.start)
  const endDate = new Date(workout.end)
  const durationSec = Math.round((endDate.getTime() - startDate.getTime()) / 1000)

  // Construct workout object
  return {
    userId,
    externalId: workout.id, // Whoop UUID
    source: 'whoop',
    date: startDate,
    title: type === 'Other' ? `Whoop Activity` : type,
    description: `Imported from Whoop. Sport ID: ${workout.sport_id}`,
    type,
    durationSec,
    distanceMeters: workout.score.distance_meter || null,
    elevationGain: workout.score.altitude_gain_meter
      ? Math.round(workout.score.altitude_gain_meter)
      : null,

    // HR Data
    averageHr: Math.round(workout.score.average_heart_rate),
    maxHr: Math.round(workout.score.max_heart_rate),

    // WHOOP states the energy burned in kilojoules, which is not the mechanical work.
    calories: workout.score.kilojoule ? Math.round(workout.score.kilojoule / 4.184) : null,
    kilojoules: null,

    // Whoop specific metrics mapped to generic fields where possible
    // Whoop Strain (0-21) -> Intensity Factor? Not direct map.
    // Maybe store in rawJson and use for custom score.

    // Raw Data
    rawJson: workout
  }
}

/**
 * Extracts HR zone durations from Whoop workout data and formats them for WorkoutStream
 * Whoop zones are 0-5 (6 zones), our system typically expects 5 or 6 zones.
 * We'll map them to a JSON object that can be stored in WorkoutStream.hrZoneTimes (if we add it)
 * or return them as a separate object.
 */
export function extractWhoopHrZones(workout: WhoopWorkout) {
  if (!workout.score?.zone_durations) return null

  const zones = workout.score.zone_durations
  // Whoop gives milliseconds, we want seconds
  return [
    Math.round(zones.zone_one_milli / 1000),
    Math.round(zones.zone_two_milli / 1000),
    Math.round(zones.zone_three_milli / 1000),
    Math.round(zones.zone_four_milli / 1000),
    Math.round(zones.zone_five_milli / 1000)
  ]
}

/** The day to store a recovery under, see resolveWellnessDay. */
export function resolveWhoopRecoveryDay(userId: string, recovery: WhoopRecovery, localDay: Date) {
  return resolveWellnessDay(
    userId,
    localDay,
    getUserLocalDate('UTC', new Date(recovery.created_at)),
    (row) => row.rawJson?.recovery?.cycle_id === recovery.cycle_id
  )
}
