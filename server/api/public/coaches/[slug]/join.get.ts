import { getServerSession } from '#auth'
import { prisma } from '../../../../utils/db'
import { coachingRepository } from '../../../../utils/repositories/coachingRepository'
import { canViewPublicPage, resolveCoachPublicProfile } from '../../../../utils/public-presence'
import { buildCoachJoinExperience } from '../../../../utils/public-join'

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')
  if (!slug) {
    throw createError({ statusCode: 400, message: 'Coach slug is required.' })
  }

  const session = await getServerSession(event)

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

  if (!user || !canViewPublicPage(user, (session?.user as any)?.id)) {
    throw createError({ statusCode: 404, message: 'Coach profile not found.' })
  }

  const profile = resolveCoachPublicProfile(user)
  const viewerId = (session?.user as any)?.id
  const viewerIsOwner = viewerId === user.id
  const joinEnabled = profile.joinPage?.enabled !== false
  // This response is anonymous, so a disabled join page must not carry the invite code.
  const activeInvite = joinEnabled
    ? await coachingRepository.getActivePublicAthleteInviteForCoach(user.id)
    : null

  return {
    viewer: {
      isOwner: viewerIsOwner,
      isConnected:
        viewerId && !viewerIsOwner
          ? await coachingRepository.checkRelationship(user.id, viewerId)
          : false
    },
    fallbackToGenericJoin: !activeInvite,
    join: buildCoachJoinExperience({
      user,
      profile,
      inviteCode: activeInvite?.code || null,
      activeInviteAvailable: Boolean(activeInvite)
    })
  }
})
