import { z } from 'zod'
import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { prisma } from '../../../utils/db'
import { toPrismaNullableJsonValue } from '../../../utils/prisma-json'
import {
  collectStoredProfileUrls,
  normalizeAthletePublicProfile
} from '../../../utils/public-presence'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  rejectWhileActingAsAthlete(event.context?.session)
  const body = await readBody(event)
  const existing = await prisma.user.findUnique({
    where: { id: user.id },
    select: { athletePublicPage: true }
  })
  const profile = normalizeAthletePublicProfile(body, {
    allowedLegacyUrls: collectStoredProfileUrls(existing?.athletePublicPage)
  })

  try {
    await prisma.user.update({
      where: { id: user.id },
      data: {
        athleteProfileEnabled: profile.settings.enabled,
        athleteProfileSlug: profile.settings.slug,
        athletePublicPage: toPrismaNullableJsonValue(profile)
      }
    })
  } catch (error: any) {
    if (error?.code === 'P2002') {
      throw createError({ statusCode: 409, message: 'That athlete slug is already in use.' })
    }
    throw error
  }

  return { success: true, profile }
})
