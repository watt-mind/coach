import { rejectWhileActingAsAthlete } from '../../../../utils/acting-as-athlete'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds
} from '../../../../utils/library-access'
import {
  firstFreePlanSlug,
  normalizePublicPlanSlug,
  planPublicationSchema,
  validatePublicationState
} from '../../../../utils/public-plans'
import {
  isUnchangedLegacyPublication,
  isUnusablePlanSlug,
  reservedPlanSlugs
} from '../../../../../shared/public-plans'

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

  // The saved address comes back with every save of the form.
  const typedSlug = body.slug === existingPlan.slug ? null : body.slug
  if (isUnusablePlanSlug(typedSlug)) {
    throw createError({
      statusCode: 400,
      message: 'This page address is not valid. Use letters from a to z, numbers and hyphens.'
    })
  }

  const visibility = body.visibility ?? existingPlan.visibility
  const teamId = body.teamId === undefined ? existingPlan.teamId : body.teamId

  const accessState = body.accessState ?? existingPlan.accessState

  // A coach publishes their own templates. Who sees an athlete's plan, the athlete decides.
  const changesAccess =
    visibility !== existingPlan.visibility ||
    accessState !== existingPlan.accessState ||
    teamId !== existingPlan.teamId ||
    // Sample weeks are open to everyone, also of a plan with restricted access.
    body.sampleWeekIds?.some((id) => !existingPlan.sampleWeeks.some(({ weekId }) => weekId === id))
  if (changesAccess && existingPlan.userId === session.user.id) rejectWhileActingAsAthlete(session)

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
  // Links use the slug, so a saved one only changes when another is sent. A plan without one gets
  // it from its name once it is published. Many plans have the same name, so that slug must not
  // fail when it is taken; only one the author typed can.
  const nameSlug = normalizePublicPlanSlug(existingPlan.name) ?? 'training-plan'
  const sentSlug = normalizePublicPlanSlug(typedSlug)
  const isDerivedSlug = !existingPlan.slug && (!sentSlug || sentSlug === nameSlug)
  if (
    sentSlug &&
    !isDerivedSlug &&
    sentSlug !== existingPlan.slug &&
    reservedPlanSlugs.has(sentSlug)
  ) {
    throw createError({ statusCode: 409, message: 'That plan slug is already in use.' })
  }
  const findDerivedSlug = async () => {
    // Shortened, so that it also finds long slugs that gave way to a number.
    const plans = await prisma.trainingPlan.findMany({
      where: { slug: { startsWith: nameSlug.slice(0, 70) }, id: { not: id } },
      select: { slug: true }
    })
    return firstFreePlanSlug(
      nameSlug,
      plans.map((plan) => plan.slug)
    )
  }
  let slug: string | undefined
  if (!isDerivedSlug) slug = sentSlug ?? undefined
  else if (visibility !== 'PRIVATE') slug = await findDerivedSlug()

  const isLegacyState = isUnchangedLegacyPublication({ visibility, accessState }, existingPlan)
  validatePublicationState({
    visibility: isLegacyState ? 'PRIVATE' : visibility,
    accessState,
    slug: slug ?? existingPlan.slug,
    publicDescription: body.publicDescription ?? existingPlan.publicDescription,
    primarySport: body.primarySport ?? existingPlan.primarySport,
    skillLevel: body.skillLevel ?? existingPlan.skillLevel,
    sampleWeekIds
  })

  const save = () =>
    prisma.$transaction(async (tx) => {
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

  const updated = await save()
    .catch(async (error: any) => {
      // Another plan took the slug a moment ago.
      if (error?.code !== 'P2002' || !isDerivedSlug) throw error
      slug = await findDerivedSlug()
      return save()
    })
    .catch((error: any) => {
      if (error?.code === 'P2002') {
        throw createError({ statusCode: 409, message: 'That plan slug is already in use.' })
      }
      throw error
    })

  return { success: true, plan: updated, sampleWeekIds }
})
