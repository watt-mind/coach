import { z } from 'zod/v3'
import { createOnce } from '../../../utils/create-once'
import { requireAuth } from '../../../utils/auth-guard'
import {
  decodeDashboardLayout,
  encodeDashboardLayout
} from '../../../utils/analyticsDashboardLayout'
import { DASHBOARD_CHANGED_CODE } from '../../../../shared/dashboard-revision'
import { lockUser, USER_LOCK_TRANSACTION } from '../../../utils/user-lock'

const saveDashboardSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  layout: z.array(z.any()).optional(),
  // The `updatedAt` of the dashboard that `layout` was made from. Without it, the layout is saved
  // over whatever is stored.
  updatedAt: z.string().datetime().optional(),
  // Charts to put behind the stored ones
  addWidgets: z.array(z.record(z.any())).optional(),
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

  const { id, name, layout, updatedAt, addWidgets = [], order, scope, dateRange } = result.data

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
          select: { id: true, layout: true, updatedAt: true }
        })

        if (!existingDashboard) {
          throw createError({
            statusCode: 404,
            statusMessage: 'Dashboard not found'
          })
        }

        if (
          layout &&
          updatedAt &&
          new Date(updatedAt).getTime() !== existingDashboard.updatedAt.getTime()
        ) {
          throw createError({
            statusCode: 409,
            message: 'The dashboard was changed since it was loaded',
            data: { code: DASHBOARD_CHANGED_CODE }
          })
        }

        // A rename sends only the name and a pin only the layout, so keep what they leave out
        const stored = decodeDashboardLayout(existingDashboard.layout)
        const widgets = layout ?? stored.layout
        const pinned = new Set(widgets.map((widget) => widget?.instanceId))
        const additions = addWidgets.filter(
          (widget) => !widget.instanceId || !pinned.has(widget.instanceId)
        )

        return tx.dashboard.update({
          where: { id },
          data: {
            name,
            layout: encodeDashboardLayout(
              [...widgets, ...additions],
              scope ?? stored.scope,
              dateRange === undefined ? stored.dateRange : dateRange
            ),
            order: order !== undefined ? order : undefined
          }
        })
      }, USER_LOCK_TRANSACTION)
    }

    return await createOnce(
      body.creationId,
      user.id,
      (id) => prisma.dashboard.findUnique({ where: { id } }),
      async (id) =>
        prisma.dashboard.create({
          data: {
            ...(id && { id }),
            name: name!,
            layout: encodeDashboardLayout([...(layout ?? []), ...addWidgets], scope, dateRange),
            ownerId: user.id,
            order: order ?? (await prisma.dashboard.count({ where: { ownerId: user.id } }))
          }
        })
    )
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
