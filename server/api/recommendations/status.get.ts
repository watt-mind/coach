import { requireAuth } from '../../utils/auth-guard'
import { getTaskStatus, isTaskRunningForUser } from '../../utils/task-dispatcher'

/** The jobs behind recommendations, and what clients call them. The analysis comes first. */
const TASKS = [
  ['generate-score-explanations', 'analysis'],
  ['generate-recommendations', 'recommendation'],
  ['recommend-today-activity', 'recommendation']
] as const

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: 'Get recommendation generation status',
    description: 'Checks if recommendation generation tasks are currently running.',
    inputSchema: [
      {
        in: 'query',
        name: 'jobId',
        schema: { type: 'string' },
        description: 'Specific Job ID to check'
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
                isRunning: { type: 'boolean' },
                task: { type: 'string', nullable: true }, // 'analysis' or 'recommendation'
                status: {
                  type: 'string',
                  description:
                    'With jobId: how the job stands, such as EXECUTING, COMPLETED, FAILED, CANCELED or NOT_FOUND. UNKNOWN when it could not be checked.'
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['recommendation:read'])

  const query = getQuery(event)
  const jobId = query.jobId as string

  if (jobId) {
    let status = 'NOT_FOUND'
    for (const [identifier, task] of TASKS) {
      const run = await getTaskStatus(identifier, jobId, user.id)
      status = run.status ?? status
      if (run.isRunning) return { isRunning: true, task, status }
      if (status !== 'NOT_FOUND') break
    }
    return { isRunning: false, task: null, status }
  }

  for (const [identifier, task] of TASKS) {
    if (await isTaskRunningForUser(identifier, user.id)) return { isRunning: true, task }
  }

  return {
    isRunning: false,
    task: null
  }
})
