import { getServerSession } from '#auth'
import { hasActAsAthleteSelection } from '../../../utils/acting-as-athlete'
import type { CoachPublicSectionType } from '../../../../shared/public-presence'
import { prisma } from '../../../utils/db'
import type { getPublicAuthorSummary } from '../../../utils/public-plan-response'
import {
  buildFeaturedPublicPlanPreview,
  buildPublicPlanSummary
} from '../../../utils/public-plan-response'
import { canViewPublicPage, resolveCoachPublicProfile } from '../../../utils/public-presence'

function getVisibleSections(profile: any) {
  return [...(profile.sections || [])]
    .filter((section: any) => section.enabled)
    .sort((a: any, b: any) => a.order - b.order)
}

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')
  if (!slug) {
    throw createError({ statusCode: 400, message: 'Coach slug is required.' })
  }

  const session = await getServerSession(event)
  const sessionUserId = (session?.user as any)?.id
  const effectiveViewerId = hasActAsAthleteSelection(event, sessionUserId) ? null : sessionUserId

  const user = await prisma.user.findFirst({
    where: {
      AND: [
        { OR: [{ coachProfileSlug: slug }, { publicAuthorSlug: slug }] },
        { coachProfileEnabled: true },
        { deactivatedAt: null }
      ]
    },
    select: {
      id: true,
      name: true,
      image: true,
      visibility: true,
      deactivatedAt: true,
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
      trainingPlans: {
        where: {
          visibility: 'PUBLIC',
          OR: [{ accessState: 'FREE' }, { accessState: 'RESTRICTED' }]
        },
        include: {
          user: {
            select: {
              name: true,
              image: true,
              visibility: true,
              coachProfileEnabled: true,
              publicAuthorSlug: true,
              publicDisplayName: true,
              publicBio: true,
              publicLocation: true,
              publicWebsiteUrl: true,
              publicSocialLinks: true,
              publicCoachingBrand: true,
              coachProfileSlug: true,
              coachPublicPage: true
            }
          },
          blocks: {
            select: {
              id: true,
              order: true,
              name: true,
              type: true,
              weeks: {
                select: {
                  id: true,
                  weekNumber: true,
                  focus: true,
                  workouts: {
                    select: {
                      id: true,
                      title: true,
                      type: true,
                      date: true,
                      dayIndex: true,
                      durationSec: true,
                      tss: true
                    },
                    orderBy: [{ dayIndex: 'asc' }, { date: 'asc' }]
                  }
                },
                orderBy: { weekNumber: 'asc' }
              }
            }
          },
          sampleWeeks: {
            select: {
              weekId: true
            }
          }
        },
        orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }]
      }
    }
  })

  if (!user || !canViewPublicPage(user, effectiveViewerId)) {
    throw createError({ statusCode: 404, message: 'Coach profile not found.' })
  }

  const profile = resolveCoachPublicProfile(user)
  const sections = getVisibleSections(profile)
  const isVisible = (...types: CoachPublicSectionType[]) =>
    sections.some((section: any) => types.includes(section.type))
  const showsBio = isVisible('about')
  const showsLinks = isVisible('socials')
  // Plan cards repeat the author's details, so they follow the same sections.
  const hideFromAuthor = <T extends { author: ReturnType<typeof getPublicAuthorSummary> }>(
    plan: T
  ) => ({
    ...plan,
    author: {
      ...plan.author,
      bio: showsBio ? plan.author.bio : null,
      socialLinks: showsLinks ? plan.author.socialLinks : [],
      websiteUrl: showsLinks ? plan.author.websiteUrl : null
    }
  })
  const plans = user.trainingPlans.map((plan) => hideFromAuthor(buildPublicPlanSummary(plan)))
  const featuredPlanMeta = [...(profile.settings.featuredPlanMeta || [])].sort(
    (a, b) => a.order - b.order
  )
  const featuredPlanMetaMap = new Map(featuredPlanMeta.map((item) => [item.planId, item]))
  const featuredPlanIds = new Set(featuredPlanMeta.map((item) => item.planId))
  const featuredPlans = user.trainingPlans
    .filter((plan) => featuredPlanIds.has(plan.id) || plan.isFeatured)
    .map((plan) =>
      hideFromAuthor(
        buildFeaturedPublicPlanPreview(plan, {
          highlightWeekId: featuredPlanMetaMap.get(plan.id)?.highlightWeekId || null,
          coachNote: featuredPlanMetaMap.get(plan.id)?.coachNote || null,
          order: featuredPlanMetaMap.get(plan.id)?.order ?? Number.MAX_SAFE_INTEGER
        })
      )
    )
    .sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name))
  const remainingPlans = plans.filter(
    (plan) => !featuredPlans.some((featured) => featured.id === plan.id)
  )

  const { startPage: _startPage, joinPage: _joinPage, ...publicProfile } = profile

  return {
    ownerId: user.id,
    author: {
      image: user.image,
      name: user.name
    },
    profile: {
      ...publicProfile,
      // Section content is stored beside the sections, so hidden sections need it removed too.
      // The cover image belongs to the hero, which is always visible.
      settings: {
        ...profile.settings,
        bio: showsBio ? profile.settings.bio : null,
        socialLinks: showsLinks ? profile.settings.socialLinks : [],
        websiteUrl: showsLinks ? profile.settings.websiteUrl : null,
        specialties: isVisible('specialties', 'credibility') ? profile.settings.specialties : [],
        credentials: isVisible('credentials', 'credibility') ? profile.settings.credentials : []
      },
      sections,
      media: (profile.media ?? []).filter(
        (item) => item.kind !== 'gallery' || isVisible('gallery')
      ),
      testimonials: isVisible('testimonials', 'credibility') ? profile.testimonials : []
    },
    plans,
    featuredPlans,
    remainingPlans,
    viewer: {
      isOwner: Boolean(effectiveViewerId && effectiveViewerId === user.id)
    }
  }
})
