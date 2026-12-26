import { z } from 'zod/v3'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '../../../utils/auth-guard'

const createWidgetSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  // What /api/analytics/query needs to draw the chart; the rest is stored as it comes.
  config: z
    .object({
      source: z.enum(['workouts', 'wellness', 'nutrition']),
      metrics: z
        .array(
          z
            .object({
              field: z.string().min(1),
              aggregation: z.enum(['sum', 'avg', 'max', 'min', 'count'])
            })
            .passthrough()
        )
        .min(1)
    })
    .passthrough()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)

  const result = createWidgetSchema.safeParse(body)
  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid widget configuration'
    })
  }

  let widget
  const isUpdate = Boolean(result.data.id)

  if (isUpdate) {
    const existingWidget = await prisma.widget.findFirst({
      where: {
        id: result.data.id,
        ownerId: user.id
      },
      select: { id: true }
    })

    if (!existingWidget) {
      throw createError({
        statusCode: 404,
        statusMessage: 'Widget not found'
      })
    }

    widget = await prisma.widget.update({
      where: { id: result.data.id },
      data: {
        name: result.data.name,
        config: result.data.config as Prisma.InputJsonObject
      }
    })
  } else {
    widget = await prisma.widget.create({
      data: {
        name: result.data.name,
        config: result.data.config as Prisma.InputJsonObject,
        ownerId: user.id
      }
    })
  }

  setResponseStatus(event, isUpdate ? 200 : 201)
  return widget
})
