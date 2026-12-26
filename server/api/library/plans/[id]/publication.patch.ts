import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds
} from '../../../../utils/library-access'
import {
  normalizePublicPlanSlug,
  planPublicationSchema,
  validatePublicationState
} from '../../../../utils/public-plans'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Plan ID is required.' })
  }

  const body = await readValidatedBody(event, planPublicationSchema.parse)
  const ownerIds = getReadableLibraryOwnerIds(getLibraryAccessContext(session.user), 'all')

  const existingPlan = await prisma.trainingPlan.findFirst({
    where: { id, userId: { in: ownerIds } },
    include: {
      sampleWeeks: { select: { weekId: true } },
      blocks: {
        select: {
          weeks: {
            select: {
              id: true
            }
          }
        }
      }
    }
  })

  if (!existingPlan) {
    throw createError({ statusCode: 404, message: 'Plan not found.' })
  }

  const visibility = body.visibility ?? existingPlan.visibility
  const teamId = body.teamId === undefined ? existingPlan.teamId : body.teamId

  if (visibility === 'TEAM') {
    if (!teamId?.trim()) {
      throw createError({ statusCode: 400, message: 'Team plans require a team ID.' })
    }

    const membership = await prisma.teamMember.findFirst({
      where: { userId: existingPlan.userId, teamId, status: 'ACTIVE' }
    })
    if (!membership) {
      throw createError({ statusCode: 403, message: 'Active team membership is required.' })
    }
  }

  const availableWeekIds = new Set(
    existingPlan.blocks.flatMap((block) => block.weeks.map((week) => week.id))
  )
  // Left out of the request, the saved sample weeks stay.
  const sampleWeekIds = (
    body.sampleWeekIds ?? existingPlan.sampleWeeks.map(({ weekId }) => weekId)
  ).filter((weekId) => availableWeekIds.has(weekId))
  // Links use the slug, so a saved one only changes when another is sent.
  const slug =
    normalizePublicPlanSlug(body.slug) ??
    (existingPlan.slug ? undefined : normalizePublicPlanSlug(existingPlan.name))

  const accessState = body.accessState ?? existingPlan.accessState
  // Plans from before this rule can be public with private access; their texts stay editable.
  const isLegacyState =
    visibility === 'PUBLIC' &&
    accessState === 'PRIVATE' &&
    visibility === existingPlan.visibility &&
    accessState === existingPlan.accessState
  validatePublicationState({
    visibility: isLegacyState ? 'PRIVATE' : visibility,
    accessState,
    slug: slug ?? existingPlan.slug,
    publicDescription: body.publicDescription ?? existingPlan.publicDescription,
    primarySport: body.primarySport ?? existingPlan.primarySport,
    skillLevel: body.skillLevel ?? existingPlan.skillLevel,
    sampleWeekIds
  })

  const updated = await prisma
    .$transaction(async (tx) => {
      const plan = await tx.trainingPlan.update({
        where: { id },
        data: {
          visibility: body.visibility,
          accessState: body.accessState,
          slug,
          primarySport: body.primarySport,
          sportSubtype: body.sportSubtype,
          skillLevel: body.skillLevel,
          planLanguage: body.planLanguage,
          daysPerWeek: body.daysPerWeek,
          weeklyVolumeBand: body.weeklyVolumeBand,
          goalLabel: body.goalLabel,
          equipmentTags: body.equipmentTags,
          publicHeadline: body.publicHeadline,
          publicDescription: body.publicDescription,
          methodology: body.methodology,
          whoItsFor: body.whoItsFor,
          faq: body.faq,
          extraContent: body.extraContent,
          ...(session.user?.isAdmin && !session.user.isCoaching
            ? { isFeatured: body.isFeatured }
            : {}),
          teamId: body.teamId
        }
      })

      if (body.sampleWeekIds) {
        await tx.trainingPlanPublicSampleWeek.deleteMany({
          where: { planId: id }
        })

        if (sampleWeekIds.length > 0) {
          await tx.trainingPlanPublicSampleWeek.createMany({
            data: sampleWeekIds.map((weekId) => ({
              planId: id,
              weekId
            }))
          })
        }
      }

      return plan
    })
    .catch((error: any) => {
      if (error?.code === 'P2002') {
        throw createError({ statusCode: 409, message: 'That plan slug is already in use.' })
      }
      throw error
    })

  return { success: true, plan: updated, sampleWeekIds }
})
