import { z } from 'zod'
import { defineEventHandler, createError, readBody } from 'h3'
import { getServerSession } from '../../../utils/session'
import { dispatchTask } from '../../../utils/task-dispatcher'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const body = await readBody(event)
  const { taskName } = body

  if (!taskName) {
    throw createError({ statusCode: 400, statusMessage: 'taskName is required' })
  }

  try {
    let runHandle
    if (taskName === 'hello-world') {
      runHandle = await dispatchTask('hello-world', { message: 'Debug Test from Admin' })
    } else if (taskName === 'sentry-error-test') {
      runHandle = await dispatchTask('sentry-error-test', {})
    } else if (taskName === 'daily-coach') {
      runHandle = await dispatchTask(
        'daily-coach',
        { userId: session.user.id, source: 'MANUAL' },
        { tags: [`user:${session.user.id}`] }
      )
    } else {
      throw createError({ statusCode: 400, statusMessage: 'Invalid task name' })
    }

    return {
      success: true,
      runId: runHandle.id,
      runUrl: `https://cloud.trigger.dev/projects/${process.env.TRIGGER_PROJECT_REF}/runs/${runHandle.id}`
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    console.error('Failed to trigger task:', error)
    throw createError({
      statusCode: 500,
      statusMessage: error.message || 'Failed to trigger task',
      data: error
    })
  }
})
