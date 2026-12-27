import { createError, defineEventHandler, getRouterParam, readBody } from 'h3'
import { getServerSession } from '../../../utils/session'
import { issuesRepository } from '../../../utils/repositories/issuesRepository'
import { z } from 'zod/v3'
import { BugStatus } from '@prisma/client'
import { createUserNotification } from '../../../utils/notifications'

const updateSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'NEED_MORE_INFO', 'RESOLVED', 'CLOSED']).optional(),
  priority: z.string().optional(),
  metadata: z.any().optional(),
  title: z.string().min(3).max(100).optional(),
  description: z.string().min(10).max(2000).optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing ID' })
  }

  const body = await readBody(event)
  const result = updateSchema.safeParse(body)

  if (!result.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid input',
      data: result.error.flatten()
    })
  }

  try {
    const report = await issuesRepository.update(id, result.data)

    // Notify user about status change if status was updated
    if (result.data.status && report) {
      await createUserNotification(report.userId, {
        title: 'Issue Updated',
        message: `Your issue "${report.title}" status is now ${report.status.replaceAll('_', ' ')}.`,
        icon: 'i-ph-bug-bold',
        link: `/issues/${report.id}`
      })
    }

    return report
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('[AdminIssuesUpdate] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Internal Server Error',
      message: 'An unexpected error occurred while updating the bug report'
    })
  }
})
