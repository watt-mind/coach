import { createOnce } from '../../../utils/create-once'
import { markHandSetLoad, recalculateTemplateLoad } from '../../../utils/template-load'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  computeStructuredWorkoutDurationSec,
  collectStrengthExercises,
  computeStrengthExerciseMetrics,
  isStrengthRoutine
} from '../../../utils/structured-workout-persistence'
import { sportOfType } from '../../../../shared/workout-support-matrix'
import { z } from 'zod/v3'
import {
  annotateLibraryOwner,
  getLibraryAccessContext,
  getWritableLibraryOwnerId,
  parseLibraryScope
} from '../../../utils/library-access'
import { normalizeStructuredStrengthWorkout } from '../../../utils/strength-exercise-library'
import {
  adaptStructuredWorkout,
  isCanonicalStructuredWorkout
} from '../../../../shared/structured-workout-contract'
import {
  hasTemplateSteps,
  prepareTemplateSteps,
  withoutLeftoverExercises
} from '../../../utils/template-structure'

const workoutTemplateSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  type: z.string().default('Ride'),
  sport: z.string().optional(),
  folderId: z.string().nullable().optional(),
  category: z.string().optional(),
  structuredWorkout: z.any().optional(),
  tags: z.array(z.string()).optional(),
  durationSec: z.number().int().optional(),
  tss: z.number().optional(),
  workIntensity: z.number().optional(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const context = getLibraryAccessContext(session.user)
  const body = await readBody(event)

  const validation = workoutTemplateSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const data = validation.data
  const ownerUserId = getWritableLibraryOwnerId(
    context,
    parseLibraryScope(data.ownerScope, 'coach')
  )

  data.structuredWorkout = withoutLeftoverExercises(data.structuredWorkout, data.type)

  if (
    Array.isArray(data.structuredWorkout?.exercises) ||
    Array.isArray(data.structuredWorkout?.blocks)
  ) {
    try {
      data.structuredWorkout = normalizeStructuredStrengthWorkout(data.structuredWorkout)
    } catch (error: any) {
      throw createError({
        statusCode: 400,
        message: error?.message || 'Invalid strength exercise payload'
      })
    }
  }
  if (hasTemplateSteps(data.structuredWorkout)) {
    data.structuredWorkout = await prepareTemplateSteps(data.structuredWorkout, {
      ownerUserId,
      workoutType: data.type,
      capturedFrom: data.structuredWorkout,
      // A copy of a saved workout keeps its targets as they are.
      normalize: !isCanonicalStructuredWorkout(data.structuredWorkout)
    })
  } else if (data.structuredWorkout) {
    const canonical = adaptStructuredWorkout(data.structuredWorkout, { source: 'TEMPLATE' })
    if (!canonical || canonical.diagnostics?.length) {
      throw createError({
        statusCode: 422,
        message: 'Template structure has unresolved target units.',
        data: { diagnostics: canonical?.diagnostics || [] }
      })
    }
    data.structuredWorkout = canonical
  }

  if (data.folderId) {
    const folder = await (prisma as any).workoutTemplateFolder.findFirst({
      where: { id: data.folderId, userId: ownerUserId }
    })

    if (!folder) {
      throw createError({ statusCode: 404, message: 'Folder not found' })
    }
  }

  // Calculate duration/load if structure is provided but explicit values are missing
  if (!data.durationSec && data.structuredWorkout) {
    data.durationSec = computeStructuredWorkoutDurationSec(data.structuredWorkout, data.type)
  }
  if (Array.isArray(data.structuredWorkout?.exercises)) {
    const strengthMetrics = computeStrengthExerciseMetrics(
      collectStrengthExercises(data.structuredWorkout),
      isStrengthRoutine(data.structuredWorkout) ? data.durationSec : null
    )
    if (data.tss === undefined && strengthMetrics.tss > 0) data.tss = strengthMetrics.tss
    if (!data.workIntensity && strengthMetrics.workIntensity !== null) {
      data.workIntensity = strengthMetrics.workIntensity
    }
  }

  // An entered 0 is a load of its own, which nothing calculated replaces.
  if (data.tss === 0) data.structuredWorkout = markHandSetLoad(data.structuredWorkout, true)

  // Interval steps give their load too, so that a plan shows it as soon as the session is added.
  if (
    !data.tss &&
    !data.structuredWorkout?.isLoadHandSet &&
    hasTemplateSteps(data.structuredWorkout)
  ) {
    const { load } = await recalculateTemplateLoad(
      { type: data.type },
      { type: data.type, structuredWorkout: data.structuredWorkout },
      [ownerUserId]
    )
    if (load?.tss) {
      data.tss = load.tss
      data.workIntensity ||= load.workIntensity ?? undefined
    }
  }

  const include = {
    folder: {
      select: {
        id: true,
        name: true,
        parentId: true
      }
    }
  }
  const template = await createOnce<any>(
    body?.creationId,
    ownerUserId,
    (id) => (prisma as any).workoutTemplate.findUnique({ where: { id }, include }),
    (id) =>
      (prisma as any).workoutTemplate.create({
        data: {
          ...(id && { id }),
          userId: ownerUserId,
          folderId: data.folderId ?? null,
          title: data.title,
          description: data.description,
          type: data.type,
          sport: data.sport ?? sportOfType(data.type),
          category: data.category,
          structuredWorkout: data.structuredWorkout,
          tags: data.tags || [],
          durationSec: data.durationSec || 0,
          tss: data.tss,
          workIntensity: data.workIntensity
        },
        include
      })
  )

  return annotateLibraryOwner(context, template)
})
