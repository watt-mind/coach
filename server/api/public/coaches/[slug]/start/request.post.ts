import { coachingRequestNotice } from '../../../../../utils/coach-notices'
import { z } from 'zod/v3'
import { requireAuth } from '../../../../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../../../../utils/acting-as-athlete'
import { prisma } from '../../../../../utils/db'
import { createUserNotification } from '../../../../../utils/notifications'
import { canViewPublicPage, resolveCoachPublicProfile } from '../../../../../utils/public-presence'
import { coachingRepository } from '../../../../../utils/repositories/coachingRepository'

const answerSchema = z.object({
  fieldId: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(200),
  type: z.enum(['shortText', 'longText', 'singleSelect', 'yesNo']),
  answer: z.union([z.string().max(4000), z.boolean()]).nullable()
})

const requestBodySchema = z.object({
  answers: z.array(answerSchema).max(20).default([]),
  /** Set when the athlete knows that a request is waiting and wants to change it. */
  replacePending: z.boolean().default(false)
})

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')
  if (!slug) {
    throw createError({ statusCode: 400, message: 'Coach slug is required.' })
  }

  const athlete = await requireAuth(event)
  rejectWhileActingAsAthlete(event.context?.session)
  const parsed = requestBodySchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Could not create coaching request.' })
  }
  const body = parsed.data

  const coachUser = await prisma.user.findFirst({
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
      uiLanguage: true,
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

  if (!coachUser || !canViewPublicPage(coachUser, athlete.id)) {
    throw createError({ statusCode: 404, message: 'Coach profile not found.' })
  }

  const profile = resolveCoachPublicProfile(coachUser)
  if (profile.startPage?.enabled === false) {
    throw createError({ statusCode: 404, message: 'Coach start page not found.' })
  }

  const configuredFields = profile.startPage?.form?.fields || []
  const answerMap = new Map(body.answers.map((answer) => [answer.fieldId, answer]))

  for (const field of configuredFields) {
    if (!field.required) continue
    const answer = answerMap.get(field.id)
    const hasValue =
      typeof answer?.answer === 'boolean'
        ? true
        : typeof answer?.answer === 'string' && Boolean(answer.answer.trim())
    if (!hasValue) {
      throw createError({
        statusCode: 400,
        message: `${field.label} is required.`
      })
    }
  }

  const answers = configuredFields.map((field) => {
    const answer = answerMap.get(field.id)
    return {
      fieldId: field.id,
      label: field.label,
      type: field.type,
      answer:
        typeof answer?.answer === 'string'
          ? answer.answer.trim()
          : typeof answer?.answer === 'boolean'
            ? answer.answer
            : null
    }
  })

  let createdRequest
  try {
    createdRequest = await coachingRepository.createCoachingRequestForAthlete({
      coachId: coachUser.id,
      athleteId: athlete.id,
      answers,
      replacePending: body.replacePending,
      athleteSnapshot: {
        name: athlete.name,
        email: athlete.email,
        image: athlete.image
      }
    })
  } catch (error: any) {
    if (
      error?.message === 'You are already connected with this coach' ||
      error?.message === 'You already have a pending request with this coach'
    ) {
      throw createError({ statusCode: 409, message: error.message })
    }
    throw createError({
      statusCode: 400,
      message: error?.message || 'Could not create coaching request.'
    })
  }

  try {
    await createUserNotification(coachUser.id, {
      ...coachingRequestNotice(coachUser.uiLanguage, 'requested', athlete.name),
      icon: 'i-ph-user-plus-bold',
      link: '/coaching/athletes'
    })
  } catch (error) {
    console.error('[CoachStartRequest] Failed to notify coach:', error)
  }

  return {
    success: true,
    requestId: createdRequest.id,
    status: createdRequest.status
  }
})
