import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { prisma } from '../../utils/db'
import { toPrismaNullableJsonValue } from '../../utils/prisma-json'
import { lockCoachPublicProfile } from '../../utils/coach-public-page'
import { collectStoredProfileUrls, normalizeCoachPublicProfile } from '../../utils/public-presence'

function definedValues(values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  rejectWhileActingAsAthlete(event.context?.session)
  const body = await readBody(event)

  const profile = await prisma.$transaction(async (tx) => {
    // Fields left out of the request, and those this route does not know, keep what is stored.
    const stored = await lockCoachPublicProfile(tx, user.id)
    const normalizedProfile = normalizeCoachPublicProfile(
      {
        ...stored,
        settings: {
          ...stored.settings,
          ...definedValues({
            enabled: body?.enabled === undefined ? undefined : Boolean(body.enabled ?? true),
            slug: body?.publicAuthorSlug,
            displayName: body?.publicDisplayName,
            coachingBrand: body?.publicCoachingBrand,
            location: body?.publicLocation,
            websiteUrl: body?.publicWebsiteUrl,
            bio: body?.publicBio,
            visibility: body?.visibility || undefined,
            socialLinks: body?.publicSocialLinks === null ? [] : body?.publicSocialLinks,
            ctaUrl: body?.publicWebsiteUrl
          })
        }
      },
      { allowedLegacyUrls: collectStoredProfileUrls(stored) }
    )

    return await tx.user.update({
      where: { id: user.id },
      data: {
        coachProfileEnabled: normalizedProfile.settings.enabled,
        coachProfileSlug: normalizedProfile.settings.slug,
        coachPublicPage: toPrismaNullableJsonValue(normalizedProfile),
        publicAuthorSlug: normalizedProfile.settings.slug,
        publicDisplayName: normalizedProfile.settings.displayName,
        publicBio: normalizedProfile.settings.bio,
        publicLocation: normalizedProfile.settings.location,
        publicWebsiteUrl: normalizedProfile.settings.websiteUrl,
        publicSocialLinks: toPrismaNullableJsonValue(normalizedProfile.settings.socialLinks),
        publicCoachingBrand: normalizedProfile.settings.coachingBrand,
        // Only when the caller chose one; the normalized default would make the profile Private.
        ...(body?.visibility ? { visibility: normalizedProfile.settings.visibility } : {})
      } as any,
      select: {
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
        coachPublicPage: true,
        image: true,
        name: true
      }
    })
  })

  return { success: true, profile }
})
