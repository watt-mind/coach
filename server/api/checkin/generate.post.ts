import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { dailyCheckinRepository } from '../../utils/repositories/dailyCheckinRepository'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import { dispatchTask, isTaskRunningForUser } from '../../utils/task-dispatcher'
import { assertQuotaAllowed } from '../../utils/quotas/http'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { runDayTag } from '../../utils/run-day-tag'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])
  const userId = user.id
  // 0. Quota Check
  await assertQuotaAllowed(userId, 'daily_checkin', undefined, event)

  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  // Check if already exists
  const checkin = await dailyCheckinRepository.getByDate(userId, today)

  // Check if stuck in PENDING state (older than 30s)
  const isStuckPending =
    checkin?.status === 'PENDING' && Date.now() - checkin.updatedAt.getTime() > 30 * 1000

  // If exists and completed/pending (and not stuck), return it (unless force regenerate)
  // The UI can handle "regenerate" by passing a flag.
  const body = await readBody(event).catch(() => ({}))
  const force = body.force === true

  if (checkin && !force && !isStuckPending) {
    return checkin
  }

  // Asked for again while a job is queued or running: that one brings the questions.
  const isRunning = isTaskRunningForUser('generate-daily-checkin', userId, undefined, today)
  if (await isRunning.catch(() => false)) {
    return checkin
      ? { ...checkin, status: 'PENDING' }
      : { status: 'PENDING', date: today, questions: [] }
  }

  // Trigger the task (without creating a DB record first)
  // If forced or stuck, use a unique key to bypass idempotency TTL
  const idempotencyKey =
    checkin && (force || isStuckPending)
      ? `${userId}-${today.getTime()}-${Date.now()}`
      : `${userId}-${today.getTime()}`

  const handle = await dispatchTask(
    'generate-daily-checkin',
    {
      userId,
      date: today,
      checkinId: checkin?.id, // Pass ID if it exists, otherwise task handles it
      source: 'user',
      // Asked for again: the worker may replace an existing check-in.
      ...(checkin
        ? {
            force: true,
            expectedUpdatedAt: checkin.updatedAt.toISOString(),
            expectedQuestions: checkin.questions
          }
        : {})
    },
    {
      idempotencyKey,
      // Short, so that generating again after a deleted check-in is not swallowed.
      idempotencyKeyTTL: '30s',
      concurrencyKey: userId,
      tags: [`user:${userId}`, runDayTag(today)]
    }
  )

  await publishTaskRunStartedEvent(userId, 'generate-daily-checkin', handle)

  // Return existing checkin if available, otherwise a placeholder
  // The UI will switch to "Loading" because of the task trigger + WebSocket
  if (checkin) {
    return { ...checkin, status: 'PENDING' } // Hint to UI that it's updating
  }

  return {
    status: 'PENDING',
    date: today,
    questions: []
  }
})
