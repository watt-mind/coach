import { prisma } from '../../utils/db'
import { coachingRepository } from '../../utils/repositories/coachingRepository'
import { buildCoachJoinExperience } from '../../utils/public-join'
import { resolveCoachPublicProfile } from '../../utils/public-presence'
import { getServerSession } from '../../utils/session'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching', 'Invites'],
    summary: 'Get invite details',
    description: 'Returns metadata for a coaching or team invitation code.',
    inputSchema: [
      {
        name: 'code',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: { description: 'Success' },
      404: { description: 'Invite not found' }
    }
  }
})

/** Joining a second time does nothing, so the page says so instead of offering it. */
async function isConnected(coachId?: string, athleteId?: string) {
  if (!coachId || !athleteId || coachId === athleteId) return false
  return coachingRepository.checkRelationship(coachId, athleteId)
}

export default defineEventHandler(async (event) => {
  const code = getRouterParam(event, 'code')?.toUpperCase()

  if (!code) {
    throw createError({ statusCode: 400, message: 'Code is required' })
  }

  // Opening your own invitation offers nothing to accept.
  const viewerId = (await getServerSession(event))?.user?.id

  // 1. Check TeamInvite
  const teamInvite = await (prisma as any).teamInvite.findUnique({
    where: { code },
    include: {
      team: { select: { id: true, name: true, description: true } },
      group: { select: { id: true, name: true } },
      invitedBy: { select: { name: true } }
    }
  })

  if (teamInvite && teamInvite.status === 'PENDING' && teamInvite.expiresAt > new Date()) {
    return {
      type: 'TEAM',
      id: teamInvite.id,
      name: teamInvite.team.name,
      description: teamInvite.team.description,
      role: teamInvite.role,
      groupName: teamInvite.group?.name,
      invitedByName: teamInvite.invitedBy?.name ?? null,
      teamId: teamInvite.teamId
    }
  }

  // 2. Check CoachingInvite
  const coachingInvite = await (prisma as any).coachingInvite.findUnique({
    where: { code },
    include: {
      athlete: { select: { id: true, name: true, image: true, email: true } }
    }
  })

  if (
    coachingInvite &&
    coachingInvite.status === 'PENDING' &&
    coachingInvite.expiresAt > new Date()
  ) {
    return {
      type: 'COACHING',
      id: coachingInvite.id,
      name: coachingInvite.athlete.name || coachingInvite.athlete.email,
      image: coachingInvite.athlete.image,
      athleteId: coachingInvite.athleteId,
      isOwnInvite: coachingInvite.athleteId === viewerId,
      isConnected: await isConnected(viewerId, coachingInvite.athleteId)
    }
  }

  // 3. Check coach-generated athlete invites
  const coachAthleteInvite = await coachingRepository.getCoachAthleteInviteByCode(code)

  if (
    coachAthleteInvite &&
    coachAthleteInvite.status === 'PENDING' &&
    coachAthleteInvite.expiresAt > new Date()
  ) {
    const coachUser = await prisma.user.findUnique({
      where: { id: coachAthleteInvite.coachId },
      select: {
        id: true,
        name: true,
        email: true,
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

    const profile = coachUser ? resolveCoachPublicProfile(coachUser) : null

    return {
      type: 'ATHLETE_INVITE',
      id: coachAthleteInvite.id,
      name: coachAthleteInvite.coach.name || coachAthleteInvite.coach.email,
      image: coachAthleteInvite.coach.image,
      isOwnInvite: coachAthleteInvite.coachId === viewerId,
      isConnected: await isConnected(coachAthleteInvite.coachId, viewerId),
      coachJoin:
        coachUser && profile
          ? buildCoachJoinExperience({
              user: coachUser,
              profile,
              inviteCode: coachAthleteInvite.code,
              activeInviteAvailable: true
            })
          : null
    }
  }

  throw createError({
    statusCode: 404,
    message: 'Invalid or expired invitation code'
  })
})
