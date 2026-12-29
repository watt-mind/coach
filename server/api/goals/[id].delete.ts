import { getRouterParam } from 'h3'
import { runSerializable } from '../../utils/serializable-transaction'
import { lockUser } from '../../utils/user-lock'
import { requireAuth } from '../../utils/auth-guard'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'
import { isPlanOver } from '../../utils/plans/plan-span'

defineRouteMeta({
  openAPI: {
    tags: ['Goals'],
    summary: 'Delete goal',
    description: 'Deletes a specific goal by ID.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' }
              }
            }
          }
        }
      },
      400: { description: 'Goal has a plan that must be abandoned or archived' },
      401: { description: 'Unauthorized' },
      404: { description: 'Goal not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:write'])

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Goal ID required'
    })
  }

  try {
    return await runSerializable(async (tx) => {
      await lockUser(tx, user.id)
      const goal = await tx.goal.findUnique({
        where: { id },
        include: {
          trainingPlans: {
            select: {
              status: true,
              isTemplate: true,
              blocks: { select: { startDate: true, durationWeeks: true } }
            }
          }
        }
      })

      if (!goal || goal.userId !== user.id) {
        throw createError({
          statusCode: 404,
          statusMessage: 'Goal not found'
        })
      }

      const activePlans = goal.trainingPlans.filter(
        (plan) => plan.status === 'ACTIVE' && !plan.isTemplate
      )
      const today = activePlans.length > 0 && getUserLocalDate(await getUserTimezone(user.id))
      // A plan whose last week is over stays active, but it blocks no more than an ended one.
      if (today && activePlans.some((plan) => !isPlanOver(plan.blocks, today))) {
        throw createError({
          statusCode: 400,
          statusMessage:
            'Only drafts or templates can be permanently deleted. Linked plans must be abandoned or archived before deleting this goal.'
        })
      }

      await tx.trainingPlan.updateMany({
        where: { goalId: id, OR: [{ isTemplate: true }, { status: { not: 'DRAFT' } }] },
        data: { goalId: null }
      })
      await tx.goal.delete({
        where: { id }
      })

      return {
        success: true
      }
    })
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Error deleting goal:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to delete goal'
    })
  }
})
