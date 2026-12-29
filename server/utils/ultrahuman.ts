import type { Integration } from '@prisma/client'
import { IntegrationAuthError, IntegrationProviderError } from './integration-errors'
import { ensureCurrentToken, refreshRotatingToken } from './integration-token-refresh'
import { roundOptionalInt } from './number'
import { excerptUpstreamBody } from './upstream-error'

export interface UltrahumanSettings {
  autoSync: boolean
  preferredSyncTime: string // HH:mm format, e.g., "08:00"
  ingestWellness: boolean
}

interface UltrahumanTokenResponse {
  access_token: string
  expires_in: number
  refresh_token: string
  scope: string
  token_type: string
}

/**
 * Refreshes an expired Ultrahuman access token using the refresh token
 */
export async function refreshUltrahumanToken(integration: Integration): Promise<Integration> {
  const clientId = process.env.ULTRAHUMAN_CLIENT_ID
  const clientSecret = process.env.ULTRAHUMAN_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new Error('Ultrahuman credentials not configured')
  }

  return refreshRotatingToken(integration, async ({ id: integrationId, refreshToken }, signal) => {
    if (!refreshToken) {
      throw new IntegrationAuthError({
        provider: 'ultrahuman',
        integrationId,
        code: 'AUTH_MISSING',
        message: 'No refresh token available for Ultrahuman integration'
      })
    }

    console.log('Refreshing Ultrahuman token for integration:', integrationId)

    let response: Response
    try {
      response = await fetch('https://partner.ultrahuman.com/api/partners/oauth/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          client_secret: clientSecret
        }).toString(),
        signal
      })
    } catch {
      throw new IntegrationProviderError({
        provider: 'ultrahuman',
        integrationId,
        message: 'Ultrahuman token refresh unavailable: network error'
      })
    }

    if (!response.ok) {
      // A connection dropped mid-body must not hide the status
      const errorText = await response.text().catch(() => '')
      console.error('Ultrahuman token refresh failed:', excerptUpstreamBody(errorText))

      if (response.status === 400 || response.status === 401) {
        throw ultrahumanAuthRevoked(integrationId, response.status)
      }

      if (response.status >= 500) {
        throw new IntegrationProviderError({
          provider: 'ultrahuman',
          integrationId,
          statusCode: response.status,
          message: `Ultrahuman token refresh unavailable: ${response.status} ${response.statusText}`
        })
      }

      throw new Error(
        `Failed to refresh Ultrahuman token: ${response.status} ${response.statusText}`
      )
    }

    const tokenData: UltrahumanTokenResponse = await response.json()
    return {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: new Date(Date.now() + tokenData.expires_in * 1000)
    }
  })
}

function ultrahumanAuthRevoked(integrationId: string, statusCode: number) {
  return new IntegrationAuthError({
    provider: 'ultrahuman',
    integrationId,
    statusCode,
    message: 'Ultrahuman authorization expired or was revoked. Please reconnect Ultrahuman.'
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
  return ensureCurrentToken(integration, isTokenExpired, refreshUltrahumanToken)
}

// --- Data Fetching ---

// A 5xx is an outage on Ultrahuman's side, not an application error.
function ultrahumanApiError(response: Response, integrationId: string) {
  const message = `Ultrahuman API error: ${response.status} ${response.statusText}`
  if (response.status < 500) return new Error(message)
  return new IntegrationProviderError({
    provider: 'ultrahuman',
    integrationId,
    statusCode: response.status,
    message
  })
}

/**
 * Fetches daily metrics from Ultrahuman
 * Based on docs: /api/partners/v1/user_data/metrics?date=YYYY-MM-DD
 */
export async function fetchUltrahumanDaily(integration: Integration, date: Date) {
  const validIntegration = await ensureValidToken(integration)
  const dateStr = date.toISOString().split('T')[0]
  const request = ({ accessToken }: Integration) =>
    fetch(`https://partner.ultrahuman.com/api/partners/v1/user_data/metrics?date=${dateStr}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    })
  const isDenied = ({ status }: Response) => status === 401 || status === 403

  let response = await request(validIntegration)
  // The access token can be invalid before it expires.
  if (isDenied(response)) {
    response = await request(await refreshUltrahumanToken(validIntegration))
  }

  if (!response.ok) {
    if (isDenied(response)) {
      throw ultrahumanAuthRevoked(integration.id, response.status)
    }
    if (response.status === 404) {
      return null // No data for this date
    }

    const errorText = await response.text()
    console.error(`[Ultrahuman] API Error (daily):`, {
      status: response.status,
      statusText: response.statusText,
      error: excerptUpstreamBody(errorText)
    })
    throw ultrahumanApiError(response, integration.id)
  }

  const result = await response.json()
  return result
}

export async function fetchUltrahumanProfile(tokenOrIntegration: string | Integration) {
  let accessToken: string
  if (typeof tokenOrIntegration === 'string') {
    accessToken = tokenOrIntegration
  } else {
    const validIntegration = await ensureValidToken(tokenOrIntegration)
    accessToken = validIntegration.accessToken
  }

  const response = await fetch(
    'https://partner.ultrahuman.com/api/partners/v1/user_data/user_info',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    }
  )

  if (!response.ok) {
    // A bare access token has no integration to name yet
    const integrationId = typeof tokenOrIntegration === 'string' ? '' : tokenOrIntegration.id
    throw ultrahumanApiError(response, integrationId)
  }

  return await response.json()
}

// --- Normalization ---

export function normalizeUltrahumanWellness(dailyData: any, userId: string, date: Date) {
  if (dailyData?.data) {
    dailyData = dailyData.data
  }

  if (!dailyData || !dailyData.metric_data || !Array.isArray(dailyData.metric_data)) return null

  const metrics: Record<string, any> = {}
  for (const item of dailyData.metric_data) {
    if (item.type && item.object) {
      metrics[item.type] = item.object
    }
  }

  // Sleep Data (Capital S!)
  const sleepObj = metrics['Sleep'] || {}
  const sleepScore = sleepObj.score_trend?.day_avg ?? null

  let sleepSecs = null
  let sleepDeepSecs = null
  let sleepRemSecs = null
  let sleepLightSecs = null
  let sleepAwakeSecs = null

  if (sleepObj.quick_metrics) {
    const totalSleepMetric = sleepObj.quick_metrics.find((m: any) => m.type === 'total_sleep')
    if (totalSleepMetric) {
      sleepSecs = totalSleepMetric.value
    }
  }

  if (sleepObj.sleep_stages) {
    sleepDeepSecs =
      sleepObj.sleep_stages.find((s: any) => s.type === 'deep_sleep')?.stage_time ?? null
    sleepRemSecs =
      sleepObj.sleep_stages.find((s: any) => s.type === 'rem_sleep')?.stage_time ?? null
    sleepLightSecs =
      sleepObj.sleep_stages.find((s: any) => s.type === 'light_sleep')?.stage_time ?? null
    sleepAwakeSecs = sleepObj.sleep_stages.find((s: any) => s.type === 'awake')?.stage_time ?? null
  }

  const sleepHours = sleepSecs ? Math.round((sleepSecs / 3600) * 10) / 10 : null

  // HRV
  // Prefer avg_sleep_hrv if available, otherwise hrv.avg
  const hrv = metrics['avg_sleep_hrv']?.value ?? metrics['hrv']?.avg ?? null

  // Resting HR
  // Prefer night_rhr or sleep_rhr
  const restingHr =
    metrics['night_rhr']?.avg ?? metrics['sleep_rhr']?.value ?? metrics['hr']?.last_reading ?? null

  // Recovery/Readiness
  const recoveryScore = metrics['recovery_index']?.value ?? null
  const readiness = recoveryScore ? Math.round(recoveryScore / 10) : null

  // Body Temp
  const skinTemp = metrics['temp']?.gist_object?.avg ?? metrics['temp']?.last_reading ?? null

  // Movement. A ring that was not worn reports 0, which must not replace the value of another device.
  const steps = roundOptionalInt(metrics['steps']?.total) || null
  const totalCaloriesBurned = roundOptionalInt(metrics['calories']?.total) || null
  const activeCaloriesBurned = roundOptionalInt(metrics['calories']?.active) || null
  // Note: distance and calories not found in sample payload but keeping as fallbacks
  const distance = metrics['distance']?.total ?? null

  // VO2 Max
  const vo2max = metrics['vo2_max']?.value ?? null

  // If we have no significant data, return null to avoid creating empty records
  if (
    !hrv &&
    !restingHr &&
    !sleepSecs &&
    !sleepScore &&
    !recoveryScore &&
    !steps &&
    !totalCaloriesBurned &&
    !activeCaloriesBurned
  ) {
    return null
  }

  return {
    userId,
    date,
    hrv,
    restingHr: restingHr ? Math.round(restingHr) : null,
    sleepSecs,
    sleepHours,
    sleepScore,
    sleepDeepSecs,
    sleepRemSecs,
    sleepLightSecs,
    sleepAwakeSecs,
    readiness,
    recoveryScore,
    skinTemp,
    vo2max,
    steps,
    totalCaloriesBurned,
    activeCaloriesBurned,
    rawJson: dailyData,
    comments:
      `Ultrahuman: ${steps ? steps + ' steps' : ''}${distance ? ', ' + (distance / 1000).toFixed(1) + 'km' : ''}`.trim()
  }
}
