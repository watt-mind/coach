import { getServerSession } from '#auth'
import { hasActAsAthleteSelection } from '../../../utils/acting-as-athlete'
import { prisma } from '../../../utils/db'
import type { AthletePublicSectionType } from '../../../../shared/public-presence'
import { canViewPublicPage, resolveAthletePublicProfile } from '../../../utils/public-presence'

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')
  if (!slug) {
    throw createError({ statusCode: 400, message: 'Athlete slug is required.' })
  }

  const session = await getServerSession(event)
  const sessionUserId = (session?.user as any)?.id
  const effectiveViewerId = hasActAsAthleteSelection(event, sessionUserId) ? null : sessionUserId

  const user = await prisma.user.findFirst({
    where: {
      athleteProfileSlug: slug,
      athleteProfileEnabled: true,
      deactivatedAt: null
    },
    select: {
      id: true,
      name: true,
      image: true,
      athleteProfileEnabled: true,
      athleteProfileSlug: true,
      athletePublicPage: true,
      visibility: true,
      deactivatedAt: true
    }
  })

  if (!user || !canViewPublicPage(user, effectiveViewerId)) {
    throw createError({ statusCode: 404, message: 'Athlete profile not found.' })
  }

  const profile = resolveAthletePublicProfile(user)
  const sections = (profile.sections ?? [])
    .filter((section) => section.enabled)
    .sort((a, b) => a.order - b.order)
  const isVisible = (type: AthletePublicSectionType) =>
    sections.some((section) => section.type === type)

  const showsLinks = isVisible('socials') || isVisible('links')

  return {
    ownerId: user.id,
    author: {
      image: user.image,
      name: user.name
    },
    profile: {
      ...profile,
      settings: {
        ...profile.settings,
        bio: isVisible('story') ? profile.settings.bio : null,
        socialLinks: showsLinks ? profile.settings.socialLinks : [],
        websiteUrl: showsLinks ? profile.settings.websiteUrl : null
      },
      sections,
      // Section content is stored beside the sections, so hidden sections need it removed too.
      // The cover image belongs to the hero, which is always visible.
      media: (profile.media ?? []).filter(
        (item) => item.kind !== 'gallery' || isVisible('gallery')
      ),
      highlights: isVisible('highlights') ? profile.highlights : [],
      achievements: isVisible('achievements') ? profile.achievements : []
    },
    viewer: {
      isOwner: Boolean(effectiveViewerId && effectiveViewerId === user.id)
    }
  }
})
