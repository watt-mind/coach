import { z } from 'zod'
import { requireAuth } from '../../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../../utils/acting-as-athlete'
import { prisma } from '../../../../utils/db'
import { toPrismaNullableJsonValue } from '../../../../utils/prisma-json'
import {
  collectStoredProfileUrls,
  normalizeCoachPublicProfile,
  resolveCoachPublicProfile
} from '../../../../utils/public-presence'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  rejectWhileActingAsAthlete(event.context?.session)
  const body = await readBody(event)

  const normalizedProfile = await prisma.$transaction(async (tx) => {
    // The start and join pages share one column, so saves of either take turns.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR NO KEY UPDATE`

    const existingUser = await tx.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        image: true,
        visibility: true,
        publicAuthorSlug: true,
        publicDisplayName: true,
        publicBio: true,
        publicLocation: true,
        publicWebsiteUrl: true,
        publicSocialLinks: true,
        publicCoachingBrand: true,
        coachProfileEnabled: true,
        coachProfileSlug: true,
        coachPublicPage: true
      }
    })

    if (!existingUser) {
      throw createError({ statusCode: 404, message: 'User not found.' })
    }

    const profile = resolveCoachPublicProfile(existingUser)
    const updatedProfile = normalizeCoachPublicProfile(
      {
        ...profile,
        startPage: {
          ...profile.startPage,
          ...(body || {})
        }
      },
      { allowedLegacyUrls: collectStoredProfileUrls(profile) }
    )

    await tx.user.update({
      where: { id: user.id },
      data: {
        coachPublicPage: toPrismaNullableJsonValue(updatedProfile)
      }
    })

    return updatedProfile
  })

  return {
    success: true,
    startPage: normalizedProfile.startPage
  }
})
