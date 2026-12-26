import { getServerSession } from '#auth'
import { hasActAsAthleteSelection } from '../../../../utils/acting-as-athlete'
import { prisma } from '../../../../utils/db'
import { buildCoachStartExperience } from '../../../../utils/public-start'
import { canViewPublicPage, resolveCoachPublicProfile } from '../../../../utils/public-presence'

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')
  if (!slug) {
    throw createError({ statusCode: 400, message: 'Coach slug is required.' })
  }

  const session = await getServerSession(event)
  const sessionUserId = (session?.user as any)?.id || null
  const viewerId = hasActAsAthleteSelection(event, sessionUserId) ? null : sessionUserId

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
      email: true,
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
      coachPublicPage: true
    }
  })

  if (!user || !canViewPublicPage(user, viewerId)) {
    throw createError({ statusCode: 404, message: 'Coach profile not found.' })
  }

  const activeRelationships = viewerId
    ? await (prisma as any).coachingRelationship.findMany({
        where: {
          athleteId: viewerId,
          status: 'ACTIVE'
        },
        include: {
          coach: {
            select: {
              id: true,
              name: true,
              email: true
            }
          }
        }
      })
    : []

  const isConnected = activeRelationships.some((rel: any) => rel.coach.id === user.id)
  const pendingRequest =
    viewerId && viewerId !== user.id && !isConnected
      ? await (prisma as any).coachingRequest.findFirst({
          where: { coachId: user.id, athleteId: viewerId, status: 'PENDING' },
          select: { updatedAt: true, answers: true }
        })
      : null

  const profile = resolveCoachPublicProfile(user)
  const viewerIsOwner = viewerId === user.id

  if (profile.startPage?.enabled === false && !viewerIsOwner) {
    throw createError({ statusCode: 404, message: 'Coach start page not found.' })
  }

  return {
    ownerId: user.id,
    viewer: {
      isOwner: viewerIsOwner,
      isAuthenticated: Boolean(viewerId),
      hasActiveCoach: activeRelationships.length > 0,
      activeCoachNames: activeRelationships.map((rel: any) => rel.coach.name || rel.coach.email),
      // With this coach: the request route refuses these athletes.
      isConnected,
      // Waiting for the coach's answer. Sending again replaces it.
      pendingRequest: pendingRequest
        ? { sentAt: pendingRequest.updatedAt, answers: pendingRequest.answers ?? [] }
        : null
    },
    start: buildCoachStartExperience({
      user,
      profile,
      viewer: {
        isOwner: viewerIsOwner,
        isAuthenticated: Boolean(viewerId),
        hasActiveCoach: activeRelationships.length > 0,
        activeCoachNames: activeRelationships.map((rel: any) => rel.coach.name || rel.coach.email)
      }
    })
  }
})
