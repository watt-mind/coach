import { parseCalendarDate } from './date'
import type { Integration } from '@prisma/client'
import { IntegrationAuthError, IntegrationProviderError } from './integration-errors'
import { ensureCurrentToken, refreshRotatingToken } from './integration-token-refresh'
import { excerptUpstreamBody } from './upstream-error'
import { normalizeSnowSport } from './activity-mapping'
import { roundOptionalInt } from './number'

interface OuraTokenResponse {
  access_token: string
  expires_in: number
  refresh_token: string
  scope: string
  token_type: string
}

/** The scope of each endpoint that every connection asks access to. */
const REQUESTED_ENDPOINT_SCOPES: Record<string, string> = {
  daily_sleep: 'daily',
  sleep: 'daily',
  daily_activity: 'daily',
  daily_readiness: 'daily',
  workout: 'workout'
}

/** Endpoints that may be unavailable when the user did not grant an optional OAuth scope. */
const OPTIONAL_SCOPE_ENDPOINTS = new Set(['daily_spo2'])

/**
 * Process-local cache of endpoints that returned 401/403 for a given integration.
 * Avoids repeated unauthorized API calls (and log noise) within a worker lifetime.
 */
const unauthorizedEndpointsByIntegration = new Set<string>()

export function parseOuraScope(scope: string | null | undefined): Set<string> {
  if (!scope) return new Set()
  return new Set(
    scope
      .split(/[,\s]+/)
      .map((value) => value.trim())
      .filter(Boolean)
  )
}

export function hasOuraScope(
  integration: Pick<Integration, 'scope'> | string | null | undefined,
  requiredScope: string
): boolean {
  const scope =
    typeof integration === 'string' || integration == null ? integration : integration.scope
  if (!scope) return false
  return parseOuraScope(scope).has(requiredScope)
}

function unauthorizedEndpointKey(integrationId: string, endpoint: string): string {
  return `${integrationId}:${endpoint}`
}

/** Test helper: clear the process-local unauthorized-endpoint cache. */
export function clearOuraUnauthorizedEndpointCache(): void {
  unauthorizedEndpointsByIntegration.clear()
}

interface OuraTokenErrorPayload {
  status?: number
  error?: string
  error_description?: string
  message?: string
}

const OURA_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000
const OURA_RECONNECT_MESSAGE = 'Oura authorization expired or was revoked. Please reconnect Oura.'

const OURA_UNRECOVERABLE_REFRESH_ERRORS = new Set([
  'invalid_request',
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
  'unsupported_grant_type'
])

function parseOuraTokenErrorPayload(errorText: string): OuraTokenErrorPayload {
  try {
    return JSON.parse(errorText) as OuraTokenErrorPayload
  } catch {
    return {}
  }
}

function extractOuraRefreshErrorCode(payload: OuraTokenErrorPayload): string | undefined {
  if (typeof payload.error === 'string' && payload.error.trim()) {
    return payload.error.trim()
  }
  return undefined
}

function isUnrecoverableOuraRefreshFailure(
  status: number,
  payload: OuraTokenErrorPayload
): boolean {
  if (status === 401) return true
  if (status !== 400) return false

  const errorCode = extractOuraRefreshErrorCode(payload)?.toLowerCase()
  if (!errorCode) {
    // Oura often returns bare invalid_request / "Invalid request" for revoked tokens.
    return true
  }
  return OURA_UNRECOVERABLE_REFRESH_ERRORS.has(errorCode)
}

function throwOuraAuthRevoked(integrationId: string, statusCode?: number): never {
  throw new IntegrationAuthError({
    provider: 'oura',
    integrationId,
    code: 'AUTH_REVOKED',
    statusCode,
    message: OURA_RECONNECT_MESSAGE
  })
}

/**
 * Refreshes an expired Oura access token using the refresh token.
 * Serializes concurrent refreshes for one integration via a DB row lock so webhook
 * fan-out (Promise.all of multiple endpoints) cannot stampede Oura with duplicate refreshes.
 */
export async function refreshOuraToken(integration: Integration): Promise<Integration> {
  const clientId = process.env.OURA_CLIENT_ID
  const clientSecret = process.env.OURA_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new Error('OURA credentials not configured')
  }

  let scopeRefreshed = false

  const updated = await refreshRotatingToken(integration, async (latest, signal) => {
    if (latest.syncStatus === 'FAILED' && latest.errorMessage === OURA_RECONNECT_MESSAGE) {
      throwOuraAuthRevoked(latest.id, 400)
    }

    if (!latest.refreshToken) {
      throw new IntegrationAuthError({
        provider: 'oura',
        integrationId: latest.id,
        code: 'AUTH_MISSING',
        message: 'No refresh token available for Oura integration'
      })
    }

    console.log('Refreshing Oura token for integration:', latest.id)

    const response = await fetch('https://api.ouraring.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: latest.refreshToken,
        client_id: clientId,
        client_secret: clientSecret
      }).toString(),
      signal
    })

    if (!response.ok) {
      const errorText = await response.text()
      const payload = parseOuraTokenErrorPayload(errorText)
      const errorCode = extractOuraRefreshErrorCode(payload)

      // Log diagnostics without request/response secrets (tokens never appear here).
      console.error('Oura token refresh failed:', {
        integrationId: latest.id,
        status: response.status,
        error: errorCode ? excerptUpstreamBody(errorCode) : undefined,
        errorDescription:
          typeof payload.error_description === 'string'
            ? excerptUpstreamBody(payload.error_description)
            : undefined
      })

      if (isUnrecoverableOuraRefreshFailure(response.status, payload)) {
        throwOuraAuthRevoked(latest.id, response.status)
      }

      if (response.status >= 500) {
        throw new IntegrationProviderError({
          provider: 'oura',
          integrationId: latest.id,
          statusCode: response.status,
          message: `Oura token refresh unavailable: ${response.status} ${response.statusText}`
        })
      }

      throw new Error(`Failed to refresh Oura token: ${response.status} ${response.statusText}`)
    }

    const tokenData: OuraTokenResponse = await response.json()
    scopeRefreshed = true
    return {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: new Date(Date.now() + tokenData.expires_in * 1000),
      ...(tokenData.scope ? { scope: tokenData.scope } : {})
    }
  })

  if (scopeRefreshed) {
    // Token scopes may have changed; allow optional endpoints to be retried.
    for (const endpoint of OPTIONAL_SCOPE_ENDPOINTS) {
      unauthorizedEndpointsByIntegration.delete(unauthorizedEndpointKey(integration.id, endpoint))
    }
  }

  return updated
}

/**
 * Checks if a token is expired or about to expire (within 5 minutes)
 */
function isTokenExpired(integration: Integration): boolean {
  if (!integration.expiresAt) {
    return false // If no expiry is set, assume it's valid
  }

  const now = new Date()
  const expiryWithBuffer = new Date(integration.expiresAt.getTime() - OURA_TOKEN_REFRESH_BUFFER_MS)
  return now >= expiryWithBuffer
}

/**
 * Ensures the integration has a valid access token, refreshing if necessary.
 * Re-reads the DB first so parallel webhook fetchers can reuse a just-rotated token.
 */
export async function ensureValidOuraToken(integration: Integration): Promise<Integration> {
  return ensureCurrentToken(integration, isTokenExpired, refreshOuraToken)
}

async function ensureValidToken(integration: Integration): Promise<Integration> {
  return ensureValidOuraToken(integration)
}

// --- Data Fetching ---

/**
 * Fetches all records of a date range. An endpoint the athlete gave no access to returns nothing
 * and is added to `denied`; a revoked authorization throws.
 */
export async function fetchOuraData(
  integration: Integration,
  endpoint: string,
  startDate: Date,
  endDate: Date,
  denied?: Set<string>
) {
  const cacheKey = unauthorizedEndpointKey(integration.id, endpoint)
  if (OPTIONAL_SCOPE_ENDPOINTS.has(endpoint) && unauthorizedEndpointsByIntegration.has(cacheKey)) {
    return []
  }

  let validIntegration = await ensureValidToken(integration)
  const requestedScope = REQUESTED_ENDPOINT_SCOPES[endpoint]
  // A denial of an endpoint the athlete gave no access to says nothing about the token.
  let canRefresh =
    requestedScope !== undefined &&
    (!validIntegration.scope || hasOuraScope(validIntegration, requestedScope))

  const url = new URL(`https://api.ouraring.com/v2/usercollection/${endpoint}`)
  // Oura expects YYYY-MM-DD for most daily endpoints, but ISO for others.
  // The spec says "start_date" and "end_date" can be date or date-time.
  // For daily collections, date string 'YYYY-MM-DD' is usually best.
  // We'll use YYYY-MM-DD part of ISO string.
  url.searchParams.set('start_date', startDate.toISOString().split('T')[0]!)
  url.searchParams.set('end_date', endDate.toISOString().split('T')[0]!)

  const allRecords: any[] = []
  let nextToken: string | undefined

  while (true) {
    if (nextToken) {
      url.searchParams.set('next_token', nextToken)
    }

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${validIntegration.accessToken}`
      }
    })

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        if (OPTIONAL_SCOPE_ENDPOINTS.has(endpoint)) {
          // Missing optional scopes are expected for older/re-auth'd tokens — stay quiet.
          unauthorizedEndpointsByIntegration.add(cacheKey)
          return []
        }
        if (response.status === 401 && canRefresh) {
          // The refresh fails for a revoked authorization, so a denial after it is a missing scope.
          validIntegration = await refreshOuraToken(validIntegration)
          canRefresh = false
          continue
        }
        denied?.add(endpoint)
        console.warn(`[Oura] Skipping ${endpoint}: Token not authorized (check scopes).`)
        return []
      }
      if (response.status === 404) {
        return [] // No data for this endpoint/period
      }

      const errorText = await response.text()
      console.error(`[Oura] API Error (${endpoint}):`, {
        status: response.status,
        statusText: response.statusText,
        error: excerptUpstreamBody(errorText)
      })
      throw new Error(`Oura API error: ${response.status} ${response.statusText}`)
    }

    const data = await response.json()
    allRecords.push(...(data.data || [])) // Oura V2 usually wraps list in 'data'
    nextToken = data.next_token
    if (!nextToken) return allRecords
  }
}

export async function fetchOuraObjectDay(integration: Integration, type: unknown, id: unknown) {
  if (
    typeof type !== 'string' ||
    ![
      'daily_sleep',
      'sleep',
      'daily_activity',
      'daily_readiness',
      'daily_spo2',
      'daily_stress',
      'vo2_max',
      'workout'
    ].includes(type) ||
    typeof id !== 'string' ||
    !/^[-a-zA-Z0-9_]+$/.test(id)
  )
    return null
  const token = await ensureValidToken(integration)
  const response = await fetch(`https://api.ouraring.com/v2/usercollection/${type}/${id}`, {
    headers: { Authorization: `Bearer ${token.accessToken}` }
  })
  if ([401, 403, 404].includes(response.status)) return null
  if (!response.ok) throw new Error(`Oura API error: ${response.status} ${response.statusText}`)
  const { day } = await response.json()
  return typeof day === 'string' ? parseCalendarDate(day) : null
}

export async function fetchOuraDailySleep(
  integration: Integration,
  startDate: Date,
  endDate: Date,
  denied?: Set<string>
) {
  return fetchOuraData(integration, 'daily_sleep', startDate, endDate, denied)
}

export async function fetchOuraSleepPeriods(
  integration: Integration,
  startDate: Date,
  endDate: Date,
  denied?: Set<string>
) {
  return fetchOuraData(integration, 'sleep', startDate, endDate, denied)
}

export async function fetchOuraDailyActivity(
  integration: Integration,
  startDate: Date,
  endDate: Date,
  denied?: Set<string>
) {
  return fetchOuraData(integration, 'daily_activity', startDate, endDate, denied)
}

export async function fetchOuraDailyReadiness(
  integration: Integration,
  startDate: Date,
  endDate: Date,
  denied?: Set<string>
) {
  return fetchOuraData(integration, 'daily_readiness', startDate, endDate, denied)
}

export async function fetchOuraWorkouts(
  integration: Integration,
  startDate: Date,
  endDate: Date,
  denied?: Set<string>
) {
  return fetchOuraData(integration, 'workout', startDate, endDate, denied)
}

export async function fetchOuraDailySpO2(integration: Integration, startDate: Date, endDate: Date) {
  // Older tokens may omit spo2Daily; skip the call entirely when scope is known.
  if (integration.scope && !hasOuraScope(integration, 'spo2Daily')) {
    return []
  }
  return fetchOuraData(integration, 'daily_spo2', startDate, endDate)
}

export async function fetchOuraDailyStress(
  integration: Integration,
  startDate: Date,
  endDate: Date
) {
  return fetchOuraData(integration, 'daily_stress', startDate, endDate)
}

export async function fetchOuraVO2Max(integration: Integration, startDate: Date, endDate: Date) {
  return fetchOuraData(integration, 'vo2_max', startDate, endDate)
}

export async function fetchOuraPersonalInfo(tokenOrIntegration: string | Integration) {
  let accessToken: string
  if (typeof tokenOrIntegration === 'string') {
    accessToken = tokenOrIntegration
  } else {
    const validIntegration = await ensureValidToken(tokenOrIntegration)
    accessToken = validIntegration.accessToken
  }

  const response = await fetch('https://api.ouraring.com/v2/usercollection/personal_info', {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  })

  if (!response.ok) {
    throw new Error(`Oura API error: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

// --- Normalization ---

/** Oura records a night of three hours or more as `long_sleep`; `sleep` is anything shorter. */
const OURA_SHORTEST_NIGHT_SECS = 2 * 60 * 60
const OURA_LONG_SLEEP_SECS = 3 * 60 * 60

function isOuraNap(period: any) {
  if (['late_nap', 'rest', 'deleted'].includes(period.type)) return true
  return period.type === 'sleep' && period.total_sleep_duration < OURA_SHORTEST_NIGHT_SECS
}

/** Someone who sleeps in several short parts, as in shift work, has these as the night. */
function ouraSplitSleep(periods: any[]) {
  const parts = periods.filter((period) => period.type === 'sleep')
  const sum = (field: string) => parts.reduce((total, part) => total + (part[field] ?? 0), 0)
  if (sum('total_sleep_duration') < OURA_LONG_SLEEP_SECS) return undefined
  const longest = parts.reduce((a, b) => (b.total_sleep_duration > a.total_sleep_duration ? b : a))
  const durations = [
    'total_sleep_duration',
    'deep_sleep_duration',
    'rem_sleep_duration',
    'light_sleep_duration',
    'awake_time'
  ]
  return { ...longest, ...Object.fromEntries(durations.map((field) => [field, sum(field)])) }
}

export function normalizeOuraWellness(
  dailySleep: any,
  dailyActivity: any,
  dailyReadiness: any,
  sleepPeriods: any[],
  userId: string,
  date: Date,
  extraData: {
    spo2?: any
    stress?: any
    vo2max?: any
    personalInfo?: any
  } = {}
) {
  // Combine data into a single wellness record
  // date is expected to be the specific day (UTC midnight)

  // Check if we have any data
  if (
    !dailySleep &&
    !dailyActivity &&
    !dailyReadiness &&
    (!sleepPeriods || sleepPeriods.length === 0) &&
    !extraData.spo2 &&
    !extraData.stress &&
    extraData.vo2max?.vo2_max == null
  )
    return null

  // Oura V2 'daily_sleep' has the daily score.
  // Biometrics (HRV/RHR) are in the 'sleep' periods.
  // A nap is not the night: it would keep another device's main sleep of the day out.
  const mainSleep =
    sleepPeriods?.find((p) => p.type === 'long_sleep') ||
    sleepPeriods?.find((p) => !isOuraNap(p)) ||
    ouraSplitSleep(sleepPeriods ?? [])

  const sleepSecs = dailySleep?.total_sleep_duration || mainSleep?.total_sleep_duration
  const sleepHours = sleepSecs ? Math.round((sleepSecs / 3600) * 10) / 10 : null
  const sleepScore = dailySleep?.score
  const sleepDeepSecs = mainSleep?.deep_sleep_duration ?? null
  const sleepRemSecs = mainSleep?.rem_sleep_duration ?? null
  const sleepLightSecs = mainSleep?.light_sleep_duration ?? null
  const sleepAwakeSecs = mainSleep?.awake_time ?? null

  // Readiness Metrics
  const readinessScore = dailyReadiness?.score

  // Biometrics from Sleep period (more precise raw values)
  // lowest_heart_rate and average_hrv are the standard raw metrics in Oura V2 sleep.
  // Note: We avoid using readiness contributors (resting_heart_rate, hrv_balance)
  // because they are 0-100 scores according to the OpenAPI schema.
  const restingHr = mainSleep?.lowest_heart_rate
  const avgHrv = mainSleep?.average_hrv

  // SpO2
  const spO2 = extraData.spo2?.spo2_percentage?.average || null

  // Stress
  // We map Oura daily summary to our stress field (if we use a 1-10 or category)
  // For now, let's keep it simple or store the raw summary
  let stressLevel = null
  if (extraData.stress?.day_summary === 'stressful') stressLevel = 8
  else if (extraData.stress?.day_summary === 'normal') stressLevel = 4
  else if (extraData.stress?.day_summary === 'restored') stressLevel = 1

  // VO2 Max
  const vo2max = extraData.vo2max?.vo2_max || null

  // Recovery Score (mapping 0-100 readiness to our 1-10)
  const recoveryScore = readinessScore ? Math.round(readinessScore) : null

  return {
    userId,
    date,
    hrv: avgHrv || null,
    hrvSdnn: null,
    restingHr: restingHr ? roundOptionalInt(restingHr) : null,
    avgSleepingHr: mainSleep?.average_heart_rate
      ? roundOptionalInt(mainSleep.average_heart_rate)
      : null,
    sleepSecs: sleepSecs ? roundOptionalInt(sleepSecs) : null,
    sleepHours,
    sleepScore: sleepScore ? roundOptionalInt(sleepScore) : null,
    sleepQuality: null,
    sleepDeepSecs,
    sleepRemSecs,
    sleepLightSecs,
    sleepAwakeSecs,
    readiness: readinessScore ? Math.round(readinessScore / 10) : null, // Normalize to 1-10
    recoveryScore: recoveryScore,
    soreness: null,
    fatigue: null,
    stress: stressLevel,
    mood: null,
    motivation: null,
    weight: extraData.personalInfo?.weight || null,
    spO2: spO2,
    respiration: mainSleep?.average_breath || null,
    skinTemp: dailyReadiness?.temperature_deviation ?? null,
    vo2max: vo2max,
    ctl: null,
    atl: null,
    comments: null,
    rawJson: {
      dailySleep,
      dailyActivity,
      dailyReadiness,
      sleepPeriods,
      ...extraData
    }
  }
}

export function normalizeOuraWorkout(workout: any, userId: string) {
  // workout object from /v2/usercollection/workout
  const startDate = new Date(workout.start_datetime)
  const endDate = new Date(workout.end_datetime)
  const durationSec = Math.round((endDate.getTime() - startDate.getTime()) / 1000)

  // Map activity type
  const type = workout.activity || 'other'

  return {
    userId,
    externalId: workout.id,
    source: 'oura',
    date: startDate,
    title: `Oura ${type.charAt(0).toUpperCase() + type.slice(1)}`,
    description: `Imported from Oura`,
    type: mapOuraActivityType(type),
    durationSec,
    distanceMeters: workout.distance || null,
    elevationGain: null,
    averageHr: null, // PublicWorkout V2 doesn't have average heart rate
    maxHr: null,
    calories: workout.calories ? Math.round(workout.calories) : null,
    kilojoules: null, // Oura sends the energy burned, not the mechanical work
    rawJson: workout
  }
}

function mapOuraActivityType(ouraType: string): string {
  const map: Record<string, string> = {
    running: 'Run',
    cycling: 'Ride',
    walking: 'Walk',
    swimming: 'Swim',
    weight_training: 'WeightTraining',
    strength_training: 'WeightTraining',
    yoga: 'Yoga'
    // Add more as needed
  }
  return map[ouraType.toLowerCase()] || normalizeSnowSport(ouraType) || 'Other'
}
