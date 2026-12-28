import { createOnce } from '../../../utils/create-once'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { getLibraryAccessContext, getWritableLibraryOwnerId } from '../../../utils/library-access'
import { z } from 'zod/v3'

const createPlanTemplateSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  strategy: z.string().default('LINEAR'),
  folderId: z.string().nullable().optional(),
  ownerScope: z.enum(['athlete', 'coach']).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const context = getLibraryAccessContext(session.user)
  const body = await readBody(event)

  const validation = createPlanTemplateSchema.safeParse(body)
  if (!validation.success) {
    throw createError({ statusCode: 400, message: validation.error.message })
  }

  const { name, description, strategy, folderId, ownerScope } = validation.data
  const ownerId = getWritableLibraryOwnerId(context, ownerScope)

  if (folderId) {
    const folder = await prisma.trainingPlanFolder.findFirst({
      where: { id: folderId, userId: ownerId },
      select: { id: true }
    })
    if (!folder) {
      throw createError({ statusCode: 404, message: 'Folder not found' })
    }
  }

  // Create plan with one default block and one week
  return createOnce<any>(
    body?.creationId,
    ownerId,
    (id) => (prisma as any).trainingPlan.findUnique({ where: { id } }),
    (id) =>
      (prisma as any).trainingPlan.create({
        data: {
          ...(id && { id }),
          userId: ownerId,
          name,
          description,
          strategy,
          folderId: folderId || null,
          isTemplate: true,
          visibility: 'PRIVATE',
          accessState: 'PRIVATE',
          status: 'ACTIVE', // Blueprints are always "Active" in the library
          blocks: {
            create: {
              name: 'Base Phase',
              order: 1,
              type: 'BASE',
              primaryFocus: 'AEROBIC_ENDURANCE',
              durationWeeks: 4,
              startDate: new Date(0),
              weeks: {
                create: [
                  {
                    weekNumber: 1,
                    volumeTargetMinutes: 300,
                    tssTarget: 200,
                    startDate: new Date(0),
                    endDate: new Date(0)
                  },
                  {
                    weekNumber: 2,
                    volumeTargetMinutes: 330,
                    tssTarget: 220,
                    startDate: new Date(0),
                    endDate: new Date(0)
                  },
                  {
                    weekNumber: 3,
                    volumeTargetMinutes: 360,
                    tssTarget: 250,
                    startDate: new Date(0),
                    endDate: new Date(0)
                  },
                  {
                    weekNumber: 4,
                    volumeTargetMinutes: 240,
                    tssTarget: 150,
                    isRecovery: true,
                    startDate: new Date(0),
                    endDate: new Date(0)
                  }
                ]
              }
            }
          }
        }
      })
  )
})
