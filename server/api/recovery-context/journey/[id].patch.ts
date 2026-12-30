import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { assertNotFutureRecoveryEvent } from '../../../utils/recovery-event-day'
import {
  correctedEventType,
  JOURNEY_EVENT_EDIT_ATTEMPTS,
  updateJourneyEventAsRead
} from '../../../utils/services/journey-event-edit'
import {
  reexplainedFields,
  refreshFuelingAfterSymptom
} from '../../../utils/services/journeyService'

const bodySchema = z
  .object({
    timestamp: z.string().datetime(),
    eventType: z.enum(['SYMPTOM', 'WELLNESS_CHECK', 'RECOVERY_NOTE']),
    category: z.enum([
      'GI_DISTRESS',
      'MUSCLE_PAIN',
      'FATIGUE',
      'SLEEP',
      'MOOD',
      'CRAMPING',
      'DIZZINESS',
      'HUNGER'
    ]),
    severity: z.number().int().min(1).max(10),
    description: z.string().trim().max(500).nullable().optional()
  })
  .partial()

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])
  const body = bodySchema.parse(await readBody(event))
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing journey event id' })
  }

  for (let attempt = 0; attempt < JOURNEY_EVENT_EDIT_ATTEMPTS; attempt += 1) {
    const existing = await prisma.athleteJourneyEvent.findUnique({
      where: { id }
    })

    if (!existing) {
      throw createError({ statusCode: 404, message: 'Journey event not found' })
    }

    if (existing.userId !== user.id) {
      throw createError({ statusCode: 403, message: 'Forbidden' })
    }

    const timestamp = body.timestamp ? new Date(body.timestamp) : existing.timestamp
    if (body.timestamp) await assertNotFutureRecoveryEvent(user.id, timestamp, existing.timestamp)

    const eventType = correctedEventType(existing, body)
    const explained = await reexplainedFields(user.id, existing, {
      timestamp,
      category: body.category ?? existing.category,
      eventType: eventType ?? existing.eventType
    })

    const updated = await updateJourneyEventAsRead(existing, {
      timestamp: body.timestamp ? timestamp : undefined,
      eventType,
      category: body.category,
      severity: body.severity,
      // Left out, the note stays
      description: body.description === undefined ? undefined : body.description || null,
      ...explained?.data
    })
    if (!updated) continue
    await refreshFuelingAfterSymptom(user.id, [existing, updated])

    return updated
  }

  throw createError({
    statusCode: 409,
    message: 'This event was changed in the meantime. Reload the page and make your change again.'
  })
})
