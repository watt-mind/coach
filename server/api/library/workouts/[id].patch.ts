import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import {
  computeStructuredWorkoutDurationSec,
  collectStrengthExercises,
  computeStrengthExerciseMetrics,
  isStrengthRoutine
} from '../../../utils/structured-workout-persistence'
import { markHandSetLoad, recalculateTemplateLoad } from '../../../utils/template-load'
import {
  hasSameSteps,
  hasTemplateSteps,
  prepareTemplateSteps
} from '../../../utils/template-structure'
import { z } from 'zod/v3'
import {
  annotateLibraryOwner,
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  parseLibraryScope
} from '../../../utils/library-access'
import { normalizeStructuredStrengthWorkout } from '../../../utils/strength-exercise-library'
import { adaptStructuredWorkout } from '../../../../shared/structured-workout-contract'
import { normalizeWorkoutSport } from '../../../../shared/workout-support-matrix'

// The editor sends the whole template back, and these columns can be empty.
const workoutTemplateUpdateSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
  title: z.string().min(1).optional(),
  description: z.string().nullish(),
  type: z.string().optional(),
  sport: z.string().optional(),
  folderId: z.string().nullable().optional(),
  category: z.string().nullish(),
  structuredWorkout: z.any().optional(),
  tags: z.array(z.string()).optional(),
  durationSec: z.number().int().nullish(),
  tss: z.number().nullish(),
  workIntensity: z.number().nullish(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  const context = getLibraryAccessContext(session.user)
  const body = await readBody(event)

  const validation = workoutTemplateUpdateSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const existing = await (prisma as any).workoutTemplate.findFirst({
    where: {
      id,
      userId: {
        in: getReadableLibraryOwnerIds(
          context,
          parseLibraryScope(validation.data.ownerScope, context.isCoaching ? 'all' : 'athlete')
        )
      }
    }
  })

  if (!existing) {
    throw createError({ statusCode: 404, message: 'Template not found' })
  }

  const data = validation.data
  const ownerUserId = existing.userId

  if (data.folderId) {
    const folder = await (prisma as any).workoutTemplateFolder.findFirst({
      where: { id: data.folderId, userId: ownerUserId }
    })

    if (!folder) {
      throw createError({ statusCode: 404, message: 'Folder not found' })
    }
  }

  // Where the type has intervals, its steps count, and exercises left from another sport do not.
  const sport = normalizeWorkoutSport(data.type ?? existing.type)
  if (['ride', 'run', 'swim'].includes(sport) && data.structuredWorkout?.steps?.length) {
    const { blocks: _blocks, exercises: _exercises, ...intervals } = data.structuredWorkout
    data.structuredWorkout = intervals
  }

  if (Array.isArray(data.structuredWorkout?.exercises)) {
    try {
      data.structuredWorkout = normalizeStructuredStrengthWorkout(data.structuredWorkout)
    } catch (error: any) {
      throw createError({
        statusCode: 400,
        message: error?.message || 'Invalid strength exercise payload'
      })
    }
  }
  if (Array.isArray(data.structuredWorkout?.blocks)) {
    try {
      data.structuredWorkout = normalizeStructuredStrengthWorkout(data.structuredWorkout)
    } catch (error: any) {
      throw createError({
        statusCode: 400,
        message: error?.message || 'Invalid strength exercise payload'
      })
    }
  }
  // Only edited steps are normalized: a changed title must not rewrite, or refuse, stored ones.
  const sendsSteps = hasTemplateSteps(data.structuredWorkout)
  const editsSteps = sendsSteps && !hasSameSteps(data.structuredWorkout, existing.structuredWorkout)
  if (editsSteps) {
    const type = data.type ?? existing.type
    data.structuredWorkout = await prepareTemplateSteps(data.structuredWorkout, {
      ownerUserId,
      workoutType: type,
      previous: existing.structuredWorkout,
      // Thresholds captured for another sport do not apply.
      capturedFrom: type === existing.type ? existing.structuredWorkout : undefined
    })
  } else if (data.structuredWorkout) {
    const canonical = adaptStructuredWorkout(data.structuredWorkout, {
      source: 'TEMPLATE',
      zoneProfileSnapshot: (existing.structuredWorkout as any)?.zoneProfileSnapshot
    })
    if (sendsSteps && canonical?.diagnostics?.length) {
      data.structuredWorkout = existing.structuredWorkout
    } else if (!canonical || canonical.diagnostics?.length) {
      throw createError({
        statusCode: 422,
        message: 'Template structure has unresolved target units.',
        data: { diagnostics: canonical?.diagnostics || [] }
      })
    } else {
      data.structuredWorkout = canonical
    }
  }

  // The editors send the whole template back, so only a changed load is one set in this request.
  const setsLoad = data.tss !== undefined && data.tss !== existing.tss
  const isSentLoadHandSet = setsLoad && data.tss !== null
  // A zero is a load too; only an empty field asks for the calculated one.
  const isSentZero = data.tss === 0
  const setsIntensity =
    data.workIntensity !== undefined && data.workIntensity !== existing.workIntensity

  // Re-calculate duration/load if structure changed
  if (data.structuredWorkout && !data.durationSec) {
    data.durationSec = computeStructuredWorkoutDurationSec(
      data.structuredWorkout,
      data.type ?? existing.type
    )
  }
  if (Array.isArray(data.structuredWorkout?.exercises)) {
    const strengthMetrics = computeStrengthExerciseMetrics(
      collectStrengthExercises(data.structuredWorkout),
      isStrengthRoutine(data.structuredWorkout) ? data.durationSec : null
    )
    // An emptied load is calculated again; one that was not sent stays.
    const needsLoad = data.tss === undefined ? existing.tss == null : data.tss === null
    if (needsLoad && strengthMetrics.tss > 0) data.tss = strengthMetrics.tss
    if (!data.workIntensity && strengthMetrics.workIntensity !== null) {
      data.workIntensity = strengthMetrics.workIntensity
    }
  }

  const changesType = data.type !== undefined && data.type !== existing.type
  // The load of a strength session follows its length, which can change alone.
  const changesLength = data.durationSec && !hasTemplateSteps(existing.structuredWorkout)
  const loadStructure =
    (changesType || changesLength) && data.structuredWorkout === undefined
      ? existing.structuredWorkout
      : data.structuredWorkout
  if (loadStructure) {
    const { isHandSet, load } = await recalculateTemplateLoad(
      existing,
      {
        type: data.type ?? existing.type,
        structuredWorkout: loadStructure,
        durationSec: data.durationSec ?? existing.durationSec
      },
      [ownerUserId, context.effectiveUserId]
    )
    if (load) {
      if (!setsLoad && !isSentZero) data.tss = load.tss
      if (!setsIntensity) data.workIntensity = load.workIntensity
    }
    if (data.structuredWorkout || setsLoad)
      data.structuredWorkout = markHandSetLoad(
        loadStructure,
        setsLoad ? isSentLoadHandSet : isSentZero || isHandSet
      )
  } else if (setsLoad && data.structuredWorkout === undefined && existing.structuredWorkout) {
    data.structuredWorkout = markHandSetLoad(existing.structuredWorkout, isSentLoadHandSet)
  }

  const template = await (prisma as any).workoutTemplate
    .update({
      where: {
        id: existing.id,
        ...(data.expectedUpdatedAt ? { updatedAt: new Date(data.expectedUpdatedAt) } : {})
      },
      data: {
        title: data.title,
        description: data.description,
        type: data.type,
        sport: data.sport,
        folderId: data.folderId,
        category: data.category,
        structuredWorkout: data.structuredWorkout,
        tags: data.tags,
        durationSec: data.durationSec,
        tss: data.tss,
        workIntensity: data.workIntensity
      },
      include: {
        folder: {
          select: {
            id: true,
            name: true,
            parentId: true
          }
        }
      }
    })
    .catch((error: unknown) => {
      if (data.expectedUpdatedAt && (error as { code?: string })?.code === 'P2025')
        throw createError({
          statusCode: 409,
          message: 'This workout was changed after you opened it. Reload it before you save.'
        })
      throw error
    })

  return annotateLibraryOwner(context, template)
})
