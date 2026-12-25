import { requireAuth } from '../../utils/auth-guard'
import { getTaskRun } from '../../utils/task-dispatcher'

defineRouteMeta({
  // ... (omitting openAPI for brevity)
  openAPI: {
    tags: ['Goals'],
    summary: 'Get goal suggestions',
    description: 'Retrieves the status and result of a goal suggestion job.',
    inputSchema: [
      {
        name: 'jobId',
        in: 'query',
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
                status: { type: 'string' },
                output: { type: 'object', nullable: true },
                isCompleted: { type: 'boolean' },
                isFailed: { type: 'boolean' }
              }
            }
          }
        }
      },
      400: { description: 'Job ID required' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['goal:read'])
  const userId = user.id

  const query = getQuery(event)
  const jobId = query.jobId as string

  if (!jobId) {
    throw createError({
      statusCode: 400,
      message: 'Job ID is required'
    })
  }

  try {
    // Get the run status and output
    const run = await getTaskRun(jobId)
    if (!run || !run.tags.includes(`user:${userId}`)) {
      throw createError({ statusCode: 404, message: 'Suggestion job not found' })
    }

    return {
      status: run.status,
      output: run.output,
      isCompleted: run.status === 'COMPLETED',
      isFailed: run.status === 'FAILED'
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Failed to retrieve goal suggestions:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to retrieve suggestions'
    })
  }
})
