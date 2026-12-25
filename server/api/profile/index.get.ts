import { requireAuth } from '../../utils/auth-guard'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import { withSportRecordTypes } from '../../../shared/personal-best-types'
import { bodyMetricResolver } from '../../utils/services/bodyMetricResolver'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Get user profile',
    description: 'Returns the full profile and settings for the authenticated user.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                connected: { type: 'boolean' },
                profile: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', nullable: true },
                    nickname: { type: 'string', nullable: true },
                    email: { type: 'string' },
                    ftp: { type: 'integer', nullable: true },
                    maxHr: { type: 'integer', nullable: true },
                    weight: { type: 'number', nullable: true },
                    language: { type: 'string' },
                    uiLanguage: { type: 'string' },
                    distanceUnits: { type: 'string' },
                    city: { type: 'string', nullable: true },
                    country: { type: 'string', nullable: true }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['profile:read'])

  try {
    // Get user by id with all profile fields and relations
    const user = await prisma.user.findUnique({
      where: { id: authUser.id },
      select: {
        id: true,
        name: true,
        nickname: true,
        email: true,
        ftp: true,
        maxHr: true,
        lthr: true,
        weight: true,
        dob: true,
        language: true,
        uiLanguage: true,
        weightUnits: true,
        weightSourceMode: true,
        height: true,
        heightUnits: true,
        distanceUnits: true,
        temperatureUnits: true,
        defaultWorkoutStartTime: true,
        restingHr: true,
        form: true,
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
        nutritionTrackingEnabled: true,
        dashboardSettings: true,
        aiContext: true,
        accounts: {
          select: {
            provider: true,
            providerAccountId: true,
            createdAt: true,
            confirmationRequiredAt: true
          }
        },
        integrations: {
          select: {
            provider: true,
            externalUserId: true,
            syncStatus: true
          }
        },
        personalBests: {
          include: {
            workout: {
              select: {
                id: true,
                title: true
              }
            }
          }
        }
      }
    })

    if (!user) {
      throw createError({
        statusCode: 404,
        statusMessage: 'User not found'
      })
    }

    // Fetch Sport Settings (handles Default lazy creation) and effective weight in parallel,
    // forwarding dashboardSettings so bodyMetricResolver skips a second User query.
    const [sportSettings, effectiveWeight] = await Promise.all([
      sportSettingsRepository.getByUserId(user.id),
      bodyMetricResolver.resolveEffectiveWeight(user.id, {
        weight: user.weight,
        weightSourceMode: (user as any).weightSourceMode,
        weightUnits: user.weightUnits,
        dashboardSettings: user.dashboardSettings
      })
    ])
    const defaultProfile = sportSettings.find((s: any) => s.isDefault)

    // Helper to format date as YYYY-MM-DD
    const formatDate = (date: Date | null) => {
      if (!date) return null
      return date.toISOString().split('T')[0]
    }

    return {
      connected: true, // Assuming if we have user data we are "connected" to the app
      profile: {
        id: user.id,
        name: user.name,
        nickname: user.nickname,
        email: user.email,
        language: user.language || 'English',
        uiLanguage: user.uiLanguage || 'en',
        weight: user.weight,
        weightUnits: user.weightUnits || 'Kilograms',
        weightSourceMode: (user as any).weightSourceMode || 'AUTO',
        effectiveWeight: effectiveWeight.value,
        effectiveWeightSource: effectiveWeight.source,
        height: user.height,
        heightUnits: user.heightUnits || 'cm',
        distanceUnits: user.distanceUnits || 'Kilometers',
        temperatureUnits: user.temperatureUnits || 'Celsius',
        defaultWorkoutStartTime: user.defaultWorkoutStartTime,
        restingHr: defaultProfile?.restingHr || user.restingHr,
        maxHr: defaultProfile?.maxHr || user.maxHr,
        lthr: defaultProfile?.lthr || user.lthr,
        ftp: defaultProfile?.ftp || user.ftp,
        visibility: user.visibility || 'Private',
        teamVisibility: user.teamVisibility || 'COACHES_ONLY',
        sex: user.sex,
        dob: formatDate(user.dob),
        city: user.city,
        state: user.state,
        country: user.country,
        timezone: user.timezone,
        publicAuthorSlug: user.publicAuthorSlug,
        publicDisplayName: user.publicDisplayName,
        publicBio: user.publicBio,
        publicLocation: user.publicLocation,
        publicWebsiteUrl: user.publicWebsiteUrl,
        publicSocialLinks: user.publicSocialLinks,
        publicCoachingBrand: user.publicCoachingBrand,
        coachProfileEnabled: user.coachProfileEnabled,
        coachProfileSlug: user.coachProfileSlug,
        coachPublicPage: user.coachPublicPage,
        athleteProfileEnabled: user.athleteProfileEnabled,
        athleteProfileSlug: user.athleteProfileSlug,
        athletePublicPage: user.athletePublicPage,
        nutritionTrackingEnabled: user.nutritionTrackingEnabled,
        aiContext: user.aiContext,
        accounts: user.accounts.map(({ confirmationRequiredAt, ...account }) => ({
          ...account,
          // Refused at sign-in until the user connects it again from settings.
          confirmationRequired: Boolean(confirmationRequiredAt)
        })),
        integrations: user.integrations,
        sportSettings: sportSettings,
        personalBests: withSportRecordTypes(user.personalBests)
      }
    }
  } catch (error) {
    console.error('Error fetching profile:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch profile'
    })
  }
})
