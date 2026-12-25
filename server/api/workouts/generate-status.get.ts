import { requireAuth } from '../../utils/auth-guard'
import { getTaskRunOutcome, getTaskStatus, isTaskRunningForUser } from '../../utils/task-dispatcher'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Ad-hoc workout generation status',
    description:
      'Returns whether an ad-hoc workout generation job is still running and, for a given job, how it ended.',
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
                task: { type: 'string', nullable: true },
                status: { type: 'string', enum: ['running', 'completed', 'failed', 'unknown'] },
                plannedWorkoutId: {
                  type: 'string',
                  description: 'The generated workout, once the job has saved it.'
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
  const user = await requireAuth(event, ['workout:write'])
  const query = getQuery(event)
  const jobId = typeof query.jobId === 'string' ? query.jobId : undefined

  if (jobId) {
    const run = await getTaskStatus('generate-ad-hoc-workout', jobId, user.id)
    const output = run.output as { success?: boolean; plannedWorkoutId?: string } | null | undefined
    const outcome = getTaskRunOutcome(run.status)
    return {
      isRunning: run.isRunning,
      task: run.isRunning ? 'generate-ad-hoc-workout' : null,
      status: outcome === 'completed' && output?.success === false ? 'failed' : outcome,
      ...(output?.plannedWorkoutId ? { plannedWorkoutId: output.plannedWorkoutId } : {})
    }
  }

  const isRunning = await isTaskRunningForUser('generate-ad-hoc-workout', user.id)
  return {
    isRunning,
    task: isRunning ? 'generate-ad-hoc-workout' : null,
    // Without a job there is no telling how the last one ended.
    status: isRunning ? 'running' : 'unknown'
  }
})
