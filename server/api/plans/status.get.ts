import { requireAuth } from '../../utils/auth-guard'
import { getTaskRun, getTaskRunOutcome } from '../../utils/task-dispatcher'

const KNOWN_FAILURES = [
  'FAILED',
  'FAILURE',
  'CANCELED',
  'TIMED_OUT',
  'ABORTED',
  'CRASHED',
  'SYSTEM_FAILURE'
]

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:read'])

  const { jobId } = getQuery(event)

  if (!jobId || typeof jobId !== 'string') {
    throw createError({ statusCode: 400, message: 'Job ID is required' })
  }

  try {
    const run = await getTaskRun(jobId)
    if (!run || !run.tags.includes(`user:${user.id}`)) {
      throw createError({ statusCode: 404, message: 'Job not found' })
    }
    const outcome = getTaskRunOutcome(run.status)
    const hasFailed = outcome === 'failed'
    // A job can also end normally without having done its work, as when the allowance is used up.
    const output = run.output as { success?: boolean } | null | undefined
    const failed = hasFailed || (outcome === 'completed' && output?.success === false)
    return {
      // Clients know the names of the usual failures; a rarer one, such as EXPIRED, reads as FAILED.
      status: hasFailed && !KNOWN_FAILURES.includes(run.status) ? 'FAILED' : run.status,
      completed: failed || outcome === 'completed',
      failed,
      output
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    throw createError({ statusCode: 500, message: 'Failed to fetch job status' })
  }
})
