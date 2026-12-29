import { z } from 'zod'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { requireAuth } from '../../utils/auth-guard'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import { profileUpdateSchema } from '../../utils/schemas/profile'
import { LBS_TO_KG } from '../../utils/number'
import { bodyMetricResolver } from '../../utils/services/bodyMetricResolver'
import {
  assertPossibleSportSettings,
  ProfileInputError,
  profileUpdateService
} from '../../utils/services/profileUpdateService'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Update Profile',
    description: 'Updates the authenticated user profile and metrics (Weight, FTP, MaxHR).',
    security: [{ bearerAuth: [] }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              weight: {
                type: 'number',
                description: 'Weight in kilograms, unless weightUnits is sent as Pounds'
              },
              weightUnits: {
                type: 'string',
                enum: ['Kilograms', 'Pounds'],
                description: 'Display preference, and the unit of weight in this request'
              },
              ftp: { type: 'integer', description: 'Functional Threshold Power in Watts' },
              maxHr: { type: 'integer', description: 'Maximum Heart Rate in bpm' },
              lthr: { type: 'integer', description: 'Lactate Threshold Heart Rate in bpm' },
              dob: { type: 'string', format: 'date', description: 'Date of Birth (YYYY-MM-DD)' },
              sex: { type: 'string', enum: ['Male', 'Female', 'M', 'F'] },
              city: { type: 'string' },
              country: { type: 'string' },
              uiLanguage: { type: 'string' }
            }
          }
        }
      }
    },
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  // Check auth and scope
  const user = await requireAuth(event, ['profile:write'])

  const body = await readBody(event)
  const result = profileUpdateSchema.safeParse(body)

  if (!result.success) {
    console.warn('[PATCH /api/profile] Validation failed:', {
      userId: user.id,
      errors: result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }))
    })
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid input',
      data: result.error.issues
    })
  }

  const data = result.data
  const userId = user.id

  // Forms send every field, so only a change counts. Who sees their data, the athlete decides.
  if (
    (data.visibility !== undefined && data.visibility !== user.visibility) ||
    (data.teamVisibility !== undefined && data.teamVisibility !== user.teamVisibility)
  ) {
    rejectWhileActingAsAthlete(event.context?.session)
  }

  // Checked before anything is saved: a profile that was deleted can't be created again from an edit.
  const editedIds = (data.sportSettings ?? []).flatMap(({ id }) => id ?? [])
  const stored = data.sportSettings?.length ? await sportSettingsRepository.getByUserId(userId) : []
  if (editedIds.length > 0) {
    if (!editedIds.every((id) => stored.some((setting: any) => setting.id === id))) {
      throw createError({ statusCode: 404, message: 'Sport settings not found' })
    }
  }

  try {
    assertPossibleSportSettings(data.sportSettings ?? [], stored)
    const { sportSettings, deletedSportSettingIds, hrZones, powerZones, ...profile } = data

    // Database is standardized to Kilograms, and so is a weight sent without a unit
    if (profile.weight != null && profile.weightUnits === 'Pounds') {
      profile.weight = profile.weight * LBS_TO_KG
    }
    await profileUpdateService.updateProfile(userId, profile)

    // Update Sport Settings (if explicitly provided)
    let updatedSettings: any[] = []
    if (sportSettings || deletedSportSettingIds?.length) {
      updatedSettings = await profileUpdateService.updateSportSettings(
        userId,
        sportSettings ?? [],
        deletedSportSettingIds
      )
    }

    if (!sportSettings) {
      // Fetch latest settings (including those updated by athleteMetricsService)
      updatedSettings = await sportSettingsRepository.getByUserId(userId)
    }

    // Re-fetch user to return full updated object
    const finalUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        nickname: true,
        email: true,
        ftp: true,
        maxHr: true,
        lthr: true,
        weight: true,
        weightUnits: true,
        dashboardSettings: true,
        weightSourceMode: true,
        dob: true,
        language: true,
        uiLanguage: true,
        height: true,
        heightUnits: true,
        distanceUnits: true,
        temperatureUnits: true,
        defaultWorkoutStartTime: true,
        restingHr: true,
        visibility: true,
        teamVisibility: true,
        sex: true,
        city: true,
        state: true,
        country: true,
        timezone: true,
        publicAuthorSlug: true,
        publicDisplayName: true,
        publicBio: true,
        publicLocation: true,
        publicWebsiteUrl: true,
        publicSocialLinks: true,
        publicCoachingBrand: true,
        coachProfileEnabled: true,
        coachProfileSlug: true,
        coachPublicPage: true,
        athleteProfileEnabled: true,
        athleteProfileSlug: true,
        athletePublicPage: true,
        nutritionTrackingEnabled: true
      }
    })

    const { dashboardSettings, ...savedProfile } = finalUser!
    const effective = await bodyMetricResolver.resolveEffectiveWeight(userId, {
      ...savedProfile,
      dashboardSettings
    })
    // Helper to format date as YYYY-MM-DD
    const formatDate = (date: Date | null) => {
      if (!date) return null
      return date.toISOString().split('T')[0]
    }

    return {
      success: true,
      profile: {
        ...savedProfile,
        effectiveWeight: effective.value,
        effectiveWeightSource: effective.source,
        dob: formatDate(finalUser?.dob || null),
        // Return updated sport settings
        sportSettings: updatedSettings
      }
    }
  } catch (error: any) {
    // Deleted since the check above
    if (error?.statusCode === 404) throw error
    if (error instanceof ProfileInputError) {
      throw createError({ statusCode: 400, message: error.message })
    }
    console.error('[PATCH /api/profile] Update failed:', {
      userId: user.id,
      error
    })
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to update profile'
    })
  }
})
