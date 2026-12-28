import { z } from 'zod/v3'
import { athleteMetricsService } from '../../utils/athleteMetricsService'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { isRecordedByNow } from '../../utils/recorded-measurements'
import { withAnalysesFollowingWeight } from '../../utils/wellness-analysis-reset'
import { bodyMeasurementRepository } from '../../utils/repositories/bodyMeasurementRepository'
import {
  bodyMeasurementService,
  MeasurementUnitError,
  USER_EDITED_KEY,
  withPreviousValue
} from '../../utils/services/bodyMeasurementService'

const schema = z.object({
  recordedAt: z.string().optional(),
  value: z.number().optional(),
  unit: z.string().optional(),
  displayName: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  isDeleted: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Measurement id is required'
    })
  }

  const body = await readValidatedBody(event, (value) => schema.parse(value))
  const existing = await bodyMeasurementRepository.getByIdForUser(id, user.id)

  if (!existing) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Measurement not found'
    })
  }

  const updateData: Record<string, unknown> = {}

  if (body.recordedAt) {
    const recordedAt = new Date(body.recordedAt)
    if (Number.isNaN(recordedAt.getTime())) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Invalid recordedAt'
      })
    }
    updateData.recordedAt = recordedAt
  }

  // A form that sends an old zero weight back unchanged must still be able to edit the rest.
  const isUnchanged =
    body.value === existing.value && (body.unit ?? existing.unit) === existing.unit

  if ((body.value !== undefined || body.unit !== undefined) && !isUnchanged) {
    try {
      const normalized = bodyMeasurementService.normalizeMetricUnit(
        body.value ?? existing.value,
        body.unit ?? existing.unit,
        existing.metricKey
      )
      // The stored value is already converted, so a unit sent on its own never converts it again.
      if (body.value !== undefined || normalized.value === existing.value) {
        if (normalized.value !== existing.value) {
          bodyMeasurementService.assertPossibleValue(existing.metricKey, normalized.value)
        }
        updateData.value = normalized.value
        updateData.unit = normalized.unit
      }
    } catch (error) {
      if (error instanceof MeasurementUnitError) {
        throw createError({ statusCode: 400, message: error.message })
      }
      throw error
    }
  }

  if (body.displayName !== undefined) updateData.displayName = body.displayName
  if (body.notes !== undefined) updateData.notes = body.notes
  if (body.isDeleted !== undefined) updateData.isDeleted = body.isDeleted

  // Marks a correction or deletion so that a later provider sync does not undo it.
  const isCorrection =
    (updateData.value !== undefined && updateData.value !== existing.value) ||
    (updateData.recordedAt instanceof Date &&
      updateData.recordedAt.getTime() !== existing.recordedAt.getTime()) ||
    (updateData.isDeleted !== undefined && updateData.isDeleted !== existing.isDeleted)
  if (isCorrection) {
    updateData.customMetrics = {
      ...withPreviousValue(existing.customMetrics, existing.value),
      [USER_EDITED_KEY]: true
    }
  }

  const update = async () => {
    try {
      return await prisma.bodyMeasurementEntry.update({ where: { id }, data: updateData })
    } catch (error) {
      // Removed since the read above, for example by a wipe of the wellness data
      if ((error as { code?: string }).code !== 'P2025') throw error
      throw createError({ statusCode: 404, statusMessage: 'Measurement not found' })
    }
  }
  const save = () =>
    isCorrection && existing.metricKey === 'weight' && existing.sourceRefType === 'wellness'
      ? withAnalysesFollowingWeight(
          user.id,
          existing.sourceRefId,
          [existing.recordedAt, (updateData.recordedAt as Date | undefined) ?? existing.recordedAt],
          update
        )
      : update()
  const timezone = user.timezone || 'UTC'
  const isMovedAhead =
    updateData.recordedAt instanceof Date &&
    isRecordedByNow(existing, timezone) &&
    !isRecordedByNow({ ...existing, recordedAt: updateData.recordedAt }, timezone)
  // Only the readings of these apps are copied into the profile weight.
  const takesSyncedValueBack =
    ['intervals', 'withings', 'liftosaur'].includes(existing.source) &&
    (updateData.isDeleted === true ||
      isMovedAhead ||
      (updateData.value !== undefined && updateData.value !== existing.value))
  const saveWeight = async () => {
    const saved = await save()
    if (takesSyncedValueBack) {
      await athleteMetricsService.releaseSyncedWeight(user.id, existing.value)
    }
    return saved
  }
  const entry =
    existing.metricKey === 'weight' && isCorrection
      ? await athleteMetricsService.withFuelingFollowingWeight(user.id, saveWeight)
      : await save()

  return {
    success: true,
    entry
  }
})
