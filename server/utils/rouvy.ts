import type { Integration } from '@prisma/client'
import { ensureCurrentToken, refreshRotatingToken } from './integration-token-refresh'
import { roundOptionalInt } from './number'
import { excerptUpstreamBody } from './upstream-error'

interface RouvyTokenResponse {
  access_token: string
  refresh_token: string
  expires_in: number
  expires_at: number
}

/**
 * Refreshes an expired ROUVY access token using the refresh token
 */
export async function refreshRouvyToken(integration: Integration): Promise<Integration> {
  const clientId = process.env.ROUVY_CLIENT_ID
  const clientSecret = process.env.ROUVY_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new Error('ROUVY credentials not configured')
  }

  return refreshRotatingToken(integration, async ({ id: integrationId, refreshToken }, signal) => {
    if (!refreshToken) {
      throw new Error('No refresh token available for ROUVY integration')
    }

    console.log('Refreshing ROUVY token for integration:', integrationId)

    const formData = new URLSearchParams()
    formData.append('client_id', clientId)
    formData.append('client_secret', clientSecret)
    formData.append('grant_type', 'refresh_token')
    formData.append('refresh_token', refreshToken)

    const response = await fetch('https://api.rouvy.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: formData,
      signal
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('ROUVY token refresh failed:', excerptUpstreamBody(errorText))
      throw new Error(`Failed to refresh ROUVY token: ${response.status} ${response.statusText}`)
    }

    const tokenData: RouvyTokenResponse = await response.json()

    // Robust expiresAt calculation
    let expiresAt: Date
    if (tokenData.expires_at) {
      expiresAt = new Date(tokenData.expires_at * 1000)
    } else if (tokenData.expires_in) {
      expiresAt = new Date(Date.now() + tokenData.expires_in * 1000)
    } else {
      // Default to 1 hour if both missing
      expiresAt = new Date(Date.now() + 3600 * 1000)
    }

    return {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt
    }
  })
}

/**
 * Checks if a token is expired or about to expire (within 5 minutes)
 */
function isTokenExpired(integration: Integration): boolean {
  if (!integration.expiresAt) {
    return false
  }

  const now = new Date()
  const expiryWithBuffer = new Date(integration.expiresAt.getTime() - 5 * 60 * 1000)
  return now >= expiryWithBuffer
}

/**
 * Ensures the integration has a valid access token, refreshing if necessary
 */
async function ensureValidToken(integration: Integration): Promise<Integration> {
  return ensureCurrentToken(integration, isTokenExpired, refreshRouvyToken)
}

interface RouvyAggregate {
  min: number
  max: number
  avg: number
}

interface RouvyAggregates {
  powerWatts?: RouvyAggregate | null
  heartRateBPM?: RouvyAggregate | null
  speedMetersPerSecond?: RouvyAggregate | null
  altitudeMeters?: RouvyAggregate | null
  cadenceRPM?: RouvyAggregate | null
}

interface RouvyActivity {
  activityId: string
  activityType: 'activity' | 'workout' | 'race' | 'groupRide'
  sessionId: string | null
  routeId: string | null
  workoutId: string | null
  activityTitle: string
  startDateUTC: string
  hourOffset: number
  elapsedTimeSeconds: number
  movingTimeSeconds: number
  distanceMeters: number
  elevationGainMeters: number
  energyKcal: number
  normalizedPowerWatts: number
  intensityFactor: number
  trainingStressScore: number
  aggregates: RouvyAggregates
}

/**
 * Fetch ROUVY activities for a date range
 */
export async function fetchRouvyActivities(
  integration: Integration,
  fromDateTime?: string,
  toDateTime?: string,
  limit: number = 50,
  offset: number = 0
): Promise<RouvyActivity[]> {
  const validIntegration = await ensureValidToken(integration)

  const url = new URL('https://api.rouvy.com/activities')
  if (fromDateTime) url.searchParams.set('fromDateTime', fromDateTime)
  if (toDateTime) url.searchParams.set('toDateTime', toDateTime)
  url.searchParams.set('limit', limit.toString())
  url.searchParams.set('offset', offset.toString())

  const response = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${validIntegration.accessToken}`
    }
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error('ROUVY API Error Response:', excerptUpstreamBody(errorText))
    throw new Error(`ROUVY API error: ${response.status} ${response.statusText}`)
  }

  const data = await response.json()
  return data.activities
}

/**
 * Fetch detailed activity
 */
export async function fetchRouvyActivityDetails(
  integration: Integration,
  activityId: string
): Promise<RouvyActivity> {
  const validIntegration = await ensureValidToken(integration)

  const response = await fetch(`https://api.rouvy.com/activities/${activityId}`, {
    headers: {
      Authorization: `Bearer ${validIntegration.accessToken}`
    }
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`ROUVY API error: ${response.status} ${errorText}`)
  }

  const data = await response.json()
  return data.activity
}

/**
 * Fetch activity FIT file
 */
export async function fetchRouvyActivityFitFile(
  integration: Integration,
  activityId: string
): Promise<Buffer> {
  const validIntegration = await ensureValidToken(integration)

  const response = await fetch(`https://api.rouvy.com/activities/${activityId}/fit`, {
    headers: {
      Authorization: `Bearer ${validIntegration.accessToken}`
    }
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`ROUVY API error: ${response.status} ${errorText}`)
  }

  const arrayBuffer = await response.arrayBuffer()
  return Buffer.from(arrayBuffer)
}

/**
 * Push workout to ROUVY
 */
export async function pushRouvyWorkout(
  integration: Integration,
  plannedAt: string,
  zwoContent: string,
  filename: string = 'workout.zwo'
): Promise<any> {
  const validIntegration = await ensureValidToken(integration)

  const formData = new FormData()
  formData.append('plannedAt', plannedAt)

  const blob = new Blob([zwoContent], { type: 'application/octet-stream' })
  formData.append('file', blob, filename)

  const response = await fetch('https://api.rouvy.com/workouts/push', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${validIntegration.accessToken}`
    },
    body: formData
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`ROUVY API error: ${response.status} ${errorText}`)
  }

  return await response.json()
}

function optionalFiniteFloat(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Normalize ROUVY activity to our Workout model
 */
export function normalizeRouvyActivity(activity: RouvyActivity, userId: string) {
  const aggregates = activity.aggregates
  const normalizedPower = roundOptionalInt(activity.normalizedPowerWatts)
  const tss = optionalFiniteFloat(activity.trainingStressScore)

  return {
    userId,
    externalId: activity.activityId,
    source: 'rouvy',
    date: new Date(activity.startDateUTC),
    title: activity.activityTitle,
    description: `ROUVY ${activity.activityType} on route ${activity.routeId || 'unknown'}`,
    type: 'VirtualRide',
    durationSec: roundOptionalInt(activity.movingTimeSeconds ?? activity.elapsedTimeSeconds) ?? 0,
    distanceMeters: optionalFiniteFloat(activity.distanceMeters),
    elevationGain: roundOptionalInt(activity.elevationGainMeters),

    // Power metrics
    averageWatts: roundOptionalInt(aggregates?.powerWatts?.avg),
    maxWatts: roundOptionalInt(aggregates?.powerWatts?.max),
    normalizedPower,
    weightedAvgWatts: normalizedPower,

    // Heart rate
    averageHr: roundOptionalInt(aggregates?.heartRateBPM?.avg),
    maxHr: roundOptionalInt(aggregates?.heartRateBPM?.max),

    // Cadence
    averageCadence: roundOptionalInt(aggregates?.cadenceRPM?.avg),
    maxCadence: roundOptionalInt(aggregates?.cadenceRPM?.max),

    // Speed
    averageSpeed: optionalFiniteFloat(aggregates?.speedMetersPerSecond?.avg),

    // Training load metrics
    tss,
    trainingLoad: tss, // Using TSS as training load
    intensity: optionalFiniteFloat(activity.intensityFactor),
    calories: roundOptionalInt(activity.energyKcal),

    // Metadata
    rawJson: activity as any
  }
}
