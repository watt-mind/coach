import { z } from 'zod/v3'
import { getServerSession } from '../../../utils/session'
import { createOnce } from '../../../utils/create-once'
import { prisma } from '../../../utils/db'
import {
  annotateLibraryOwner,
  getLibraryAccessContext,
  getWritableLibraryOwnerId,
  parseLibraryScope
} from '../../../utils/library-access'
import {
  MAX_STRENGTH_SETS,
  normalizeStrengthExerciseLibraryItem
} from '../../../utils/strength-exercise-library'

const schema = z.object({
  title: z.string().min(1),
  aliases: z.array(z.string()).optional(),
  intent: z.string().optional(),
  movementPattern: z.string().optional(),
  targetMuscleGroups: z.array(z.string()).optional(),
  notes: z.string().optional(),
  videoUrl: z.string().optional(),
  sets: z.number().int().max(MAX_STRENGTH_SETS).optional(),
  reps: z.string().optional(),
  weight: z.string().optional(),
  duration: z.number().int().optional(),
  rest: z.string().optional(),
  rpe: z.number().optional(),
  prescriptionMode: z.string().optional(),
  loadMode: z.string().optional(),
  defaultRest: z.string().optional(),
  setRows: z.array(z.any()).max(MAX_STRENGTH_SETS).optional(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const body = await readBody(event)
  const validation = schema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const context = getLibraryAccessContext(session.user)
  const ownerUserId = getWritableLibraryOwnerId(
    context,
    parseLibraryScope(validation.data.ownerScope, context.isCoaching ? 'coach' : 'athlete')
  )

  let normalized: any
  try {
    normalized = normalizeStrengthExerciseLibraryItem(validation.data)
  } catch (error: any) {
    throw createError({ statusCode: 400, message: error.message })
  }

  const item = await createOnce(
    body?.creationId,
    ownerUserId,
    (id) => prisma.strengthExerciseLibraryItem.findUnique({ where: { id } }),
    (id) =>
      prisma.strengthExerciseLibraryItem.create({
        data: {
          ...normalized,
          userId: ownerUserId,
          id
        }
      })
  )

  return annotateLibraryOwner(context, item)
})
