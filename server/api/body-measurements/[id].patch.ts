import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { bodyMeasurementRepository } from '../../utils/repositories/bodyMeasurementRepository'
import {
  bodyMeasurementService,
  MeasurementUnitError,
  USER_EDITED_KEY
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

  if (body.value !== undefined || body.unit !== undefined) {
    try {
      const normalized = bodyMeasurementService.normalizeMetricUnit(
        body.value ?? existing.value,
        body.unit ?? existing.unit,
        existing.metricKey
      )
      updateData.value = normalized.value
      updateData.unit = normalized.unit
    } catch (error) {
      if (error instanceof MeasurementUnitError) {
        throw createError({ statusCode: 400, statusMessage: error.message })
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
      ...(existing.customMetrics as Record<string, unknown> | null),
      [USER_EDITED_KEY]: true
    }
  }

  const entry = await prisma.bodyMeasurementEntry.update({
    where: { id },
    data: updateData
  })

  return {
    success: true,
    entry
  }
})
