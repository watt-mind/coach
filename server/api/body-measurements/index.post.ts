import { z } from 'zod/v3'
import { athleteMetricsService } from '../../utils/athleteMetricsService'
import { requireAuth } from '../../utils/auth-guard'
import {
  bodyMeasurementService,
  MeasurementUnitError
} from '../../utils/services/bodyMeasurementService'

const schema = z.object({
  recordedAt: z.string(),
  metricKey: z.string().min(1),
  displayName: z.string().nullable().optional(),
  value: z.number(),
  unit: z.string().min(1),
  notes: z.string().nullable().optional()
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

  const save = () =>
    bodyMeasurementService.recordEntry({
      userId: user.id,
      recordedAt,
      metricKey: body.metricKey,
      displayName: body.displayName ?? null,
      value: body.value,
      unit: body.unit,
      notes: body.notes ?? null,
      source: 'manual_measurement'
    })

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
