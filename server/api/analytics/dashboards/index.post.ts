import { z } from 'zod/v3'
import { requireAuth } from '../../../utils/auth-guard'
import {
  decodeDashboardLayout,
  encodeDashboardLayout
} from '../../../utils/analyticsDashboardLayout'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../utils/user-lock'

const saveDashboardSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(100).optional(),
  layout: z.array(z.any()).optional(),
  order: z.number().int().min(0).optional(),
  scope: z
    .object({
      target: z.enum(['self', 'athlete', 'athletes', 'athlete_group', 'team']),
      targetId: z.string().optional(),
      targetIds: z.array(z.string()).optional()
    })
    .optional(),
  dateRange: z
    .object({
      type: z.enum(['rolling', 'ytd', 'fixed']),
      value: z.string().optional(),
      startDate: z.string().optional(),
      endDate: z.string().optional()
    })
    .nullable()
    .optional()
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)
  const body = await readBody(event)

  const result = saveDashboardSchema.safeParse(body)
  // An update can leave the name out, a new dashboard needs one
  if (!result.success || !(result.data.id || result.data.name)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid dashboard data'
    })
  }

  const { id, name, layout, order, scope, dateRange } = result.data

  try {
    if (id) {
      // Locked, because what the request leaves out is written back: a parallel save would be lost
      return await prisma.$transaction(async (tx) => {
        await lockUser(tx, user.id)
        const existingDashboard = await tx.dashboard.findFirst({
          where: {
            id,
            ownerId: user.id
          },
          select: { id: true, layout: true }
        })

        if (!existingDashboard) {
          throw createError({
            statusCode: 404,
            statusMessage: 'Dashboard not found'
          })
        }

        // A rename sends only the name and a pin only the layout, so keep what they leave out
        const stored = decodeDashboardLayout(existingDashboard.layout)

        return tx.dashboard.update({
          where: { id },
          data: {
            name,
            layout: encodeDashboardLayout(
              layout ?? stored.layout,
              scope ?? stored.scope,
              dateRange === undefined ? stored.dateRange : dateRange
            ),
            order: order !== undefined ? order : undefined
          }
        })
      }, USER_LOCK_TRANSACTION)
    }

    return await prisma.dashboard.create({
      data: {
        name: name!,
        layout: encodeDashboardLayout(layout ?? [], scope, dateRange),
        ownerId: user.id,
        order: order ?? (await prisma.dashboard.count({ where: { ownerId: user.id } }))
      }
    })
  } catch (error: any) {
    if (error?.statusCode) {
      throw error
    }

    console.error('[DashboardSave] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to save dashboard',
      message: 'Failed to save dashboard'
    })
  }
})
