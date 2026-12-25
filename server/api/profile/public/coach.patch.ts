import { z } from 'zod'
import { requireAuth } from '../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { prisma } from '../../../utils/db'
import { toPrismaNullableJsonValue } from '../../../utils/prisma-json'
import { lockCoachPublicProfile } from '../../../utils/coach-public-page'
import {
  collectStoredProfileUrls,
  normalizeCoachPublicProfile
} from '../../../utils/public-presence'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  rejectWhileActingAsAthlete(event.context?.session)
  const body = await readBody(event)

  try {
    const profile = await prisma.$transaction(async (tx) => {
      // The start and join pages have their own forms; the copies sent here may be out of date.
      const stored = await lockCoachPublicProfile(tx, user.id)
      const { startPage, joinPage } = stored
      const updated = normalizeCoachPublicProfile(
        { ...body, startPage, joinPage },
        { allowedLegacyUrls: collectStoredProfileUrls(stored) }
      )

      await tx.user.update({
        where: { id: user.id },
        data: {
          coachProfileEnabled: updated.settings.enabled,
          coachProfileSlug: updated.settings.slug,
          coachPublicPage: toPrismaNullableJsonValue(updated),
          publicAuthorSlug: updated.settings.slug,
          publicDisplayName: updated.settings.displayName,
          publicBio: updated.settings.bio,
          publicLocation: updated.settings.location,
          publicWebsiteUrl: updated.settings.websiteUrl,
          publicSocialLinks: toPrismaNullableJsonValue(updated.settings.socialLinks),
          publicCoachingBrand: updated.settings.coachingBrand
          // Not visibility: the form echoes what it loaded. The owner changes it through /api/profile.
        } as any
      })

      return updated
    })

    return { success: true, profile }
  } catch (error: any) {
    if (error?.code === 'P2002') {
      throw createError({ statusCode: 409, message: 'That coach slug is already in use.' })
    }
    throw error
  }
})
