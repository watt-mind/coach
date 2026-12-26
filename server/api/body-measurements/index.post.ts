import { z } from 'zod/v3'
import { athleteMetricsService } from '../../utils/athleteMetricsService'
import { requireAuth } from '../../utils/auth-guard'
import {
  bodyMeasurementService,
  MeasurementUnitError
} from '../../utils/services/bodyMeasurementService'
import { prisma } from '../../utils/db'
import { lockUser, USER_LOCK_TRANSACTION } from '../../utils/user-lock'

const schema = z.object({
  recordedAt: z.string(),
  metricKey: z.string().min(1),
  displayName: z.string().nullable().optional(),
  value: z.number(),
  unit: z.string().min(1),
  notes: z.string().nullable().optional(),
  // The same for every attempt to send one entry.
  entryId: z.string().min(1).max(64).optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  const body = await readValidatedBody(event, (value) => schema.parse(value))

  const recordedAt = new Date(body.recordedAt)
  if (Number.isNaN(recordedAt.getTime())) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid recordedAt'
    })
  }

  const input = {
    userId: user.id,
    recordedAt,
    metricKey: body.metricKey,
    displayName: body.displayName ?? null,
    value: body.value,
    unit: body.unit,
    notes: body.notes ?? null,
    source: 'manual_measurement'
  }
  const { entryId } = body
  const save = () =>
    entryId
      ? // Locked, so that an attempt that arrives while the first is being saved finds its entry.
        prisma.$transaction(async (tx) => {
          await lockUser(tx, user.id)
          return bodyMeasurementService.recordEntry(
            { ...input, sourceRefType: 'manual_entry', sourceRefId: entryId, athleteEntry: true },
            tx
          )
        }, USER_LOCK_TRANSACTION)
      : bodyMeasurementService.recordEntry(input)

  let entry
  try {
    const { value } = bodyMeasurementService.normalizeMetricUnit(
      body.value,
      body.unit,
      body.metricKey
    )
    bodyMeasurementService.assertPossibleValue(body.metricKey, value)
    entry =
      body.metricKey === 'weight'
        ? await athleteMetricsService.withFuelingFollowingWeight(user.id, save)
        : await save()
  } catch (error) {
    if (error instanceof MeasurementUnitError) {
      throw createError({ statusCode: 400, message: error.message })
    }
    throw error
  }

  return {
    success: true,
    entry
  }
})
