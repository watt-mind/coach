import { z } from 'zod'
import { prisma } from '../../../../utils/db'
import { getServerSession } from '../../../../utils/session'
import { buildGarminCoursePayload, createGarminCourse } from '../../../../utils/garmin-push'
import {
  sendWorkoutToGarmin,
  withGarminTrainingLock
} from '../../../../utils/garmin-training-publish'
import {
  GARMIN_USER_PERMISSIONS,
  hasGarminPermission,
  parseGarminScope,
  refreshGarminIntegrationPermissions
} from '../../../../utils/garmin'
import { plannedWorkoutPublishRepository } from '../../../../utils/repositories/plannedWorkoutPublishRepository'
import {
  appendPublishStalenessWarning,
  buildPublishWarnings,
  loadPlannedWorkoutPublishContext
} from '../../../../utils/planned-workout-publish-guards'
import { throwPublishPreconditionHttpError } from '../../../../utils/planned-workout-intervals-publish'
import { waitForSharedLock } from '../../../../utils/shared-lock'

type PublishDestination = 'training' | 'course'

function extractCourseGeoPoints(workout: any): any[] {
  const structured = workout?.structuredWorkout as any
  const raw = workout?.rawJson as any

  const candidates = [
    structured?.geoPoints,
    structured?.route?.geoPoints,
    structured?.route?.points,
    raw?.geoPoints,
    raw?.route?.geoPoints,
    raw?.route?.points
  ]

  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.length > 0) return candidate
  }
  return []
}

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'Publish planned workout to Garmin',
    description: 'Publishes a planned workout to Garmin Training API or Courses API.',
    responses: {
      200: { description: 'Published successfully' },
      400: { description: 'Invalid request or missing permissions' },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing workout ID' })

  const body = await readBody<{ destination?: PublishDestination }>(event).catch(() => ({}) as any)
  const destination: PublishDestination = body?.destination === 'course' ? 'course' : 'training'

  const userId = (session.user as any).id as string

  const precondition = await loadPlannedWorkoutPublishContext(userId, id)
  if (!precondition.ok) {
    throwPublishPreconditionHttpError(precondition.code, precondition.error, {
      settings_staleness: precondition.settings_staleness
    })
  }

  const { workout, settingsStaleness } = precondition.context

  const integration = await prisma.integration.findFirst({
    where: { userId, provider: 'garmin' }
  })
  if (!integration) {
    throw createError({ statusCode: 400, message: 'Garmin integration not found' })
  }

  let scopes = parseGarminScope(integration.scope)
  const requiredPermission = destination === 'training' ? 'WORKOUT_IMPORT' : 'COURSE_IMPORT'

  if (!scopes.has(requiredPermission)) {
    // The stored scope may be behind a grant made in Garmin Connect. PARTNER_WRITE is what the app
    // may do, not what the athlete allows it to.
    scopes = parseGarminScope((await refreshGarminIntegrationPermissions(integration)).scope)
    const isKnown = [...GARMIN_USER_PERMISSIONS].some((permission) => scopes.has(permission))
    if (isKnown && !scopes.has(requiredPermission)) scopes.delete('PARTNER_WRITE')
  }
  if (destination === 'training' && !hasGarminPermission(scopes, 'WORKOUT_IMPORT')) {
    throw createError({
      statusCode: 400,
      message:
        'Garmin does not let Coach Watts add workouts to your account yet. Allow it in Garmin Connect, or connect Garmin again under Settings, Apps.'
    })
  }
  if (destination === 'course' && !hasGarminPermission(scopes, 'COURSE_IMPORT')) {
    throw createError({
      statusCode: 400,
      message: 'Garmin COURSE_IMPORT permission is required. Reconnect Garmin and grant permission.'
    })
  }

  if (destination === 'training') {
    try {
      const target = await withGarminTrainingLock(id, () =>
        sendWorkoutToGarmin(integration, precondition.context)
      )
      const warnings = buildPublishWarnings(settingsStaleness)
      return {
        success: true,
        message: appendPublishStalenessWarning(
          'Workout sent to Garmin. Your watch gets it with its next sync.',
          settingsStaleness
        ),
        destination,
        ...(warnings ? { warnings } : {}),
        target
      }
    } catch (error: any) {
      throw createError({
        statusCode: Number(error?.statusCode) || 500,
        message: error?.message || 'Failed to publish to Garmin'
      })
    }
  }

  const provider = 'garmin_courses'
  const release = await waitForSharedLock(`${provider}-publish:${id}`, {
    waitMs: 20_000,
    busyError: () =>
      createError({
        statusCode: 409,
        message: 'This workout is already being published to Garmin. Try again in a moment.'
      })
  })

  try {
    const geoPoints = extractCourseGeoPoints(workout)
    const coursePayload = buildGarminCoursePayload({
      ...workout,
      geoPoints
    })

    const course = await createGarminCourse(integration, coursePayload)
    const courseId = String(course?.courseId || course?.id || '')
    if (!courseId) throw new Error('Garmin course created but no courseId was returned')

    const now = new Date()
    await plannedWorkoutPublishRepository.upsert(id, provider, {
      externalId: courseId,
      status: 'SYNCED',
      error: null,
      lastSyncedAt: now
    })

    return {
      success: true,
      message: appendPublishStalenessWarning(
        'Course published to Garmin Courses API.',
        settingsStaleness
      ),
      destination,
      ...(buildPublishWarnings(settingsStaleness)
        ? { warnings: buildPublishWarnings(settingsStaleness) }
        : {}),
      target: {
        provider,
        externalId: courseId,
        status: 'SYNCED',
        lastSyncedAt: now
      }
    }
  } catch (error: any) {
    await plannedWorkoutPublishRepository.upsert(id, provider, {
      status: 'FAILED',
      error: error?.message || 'Failed to publish to Garmin'
    })

    throw createError({
      statusCode: Number(error?.statusCode) || 500,
      message: error?.message || 'Failed to publish to Garmin'
    })
  } finally {
    await release?.()
  }
})
