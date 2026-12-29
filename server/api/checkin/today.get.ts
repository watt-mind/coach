import { requireAuth } from '../../utils/auth-guard'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import { dailyCheckinRepository } from '../../utils/repositories/dailyCheckinRepository'
import { isTaskRunningForUser } from '../../utils/task-dispatcher'
import { CHECKIN_RUN_LIMIT_MS } from '../../utils/checkin-run'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:read'])
  const userId = user.id
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  let checkin = await dailyCheckinRepository.getByDate(userId, today)

  // A regeneration that failed used to hide the questions and answers that it did not replace.
  if (
    checkin?.status === 'FAILED' &&
    Array.isArray(checkin.questions) &&
    checkin.questions.length > 0
  ) {
    await dailyCheckinRepository.closeStuck(checkin, 'COMPLETED')
    checkin = await dailyCheckinRepository.getByDate(userId, today)
  }

  // Auto-recover stuck records (zombies)
  if (checkin && (checkin.status === 'PENDING' || checkin.status === 'PROCESSING')) {
    // A job can wait or retry for longer than its limit, so the queue has the last word.
    const isStuck =
      Date.now() - checkin.updatedAt.getTime() > CHECKIN_RUN_LIMIT_MS &&
      !(await isTaskRunningForUser('generate-daily-checkin', userId).catch(() => false))

    if (isStuck) {
      const hasQuestions =
        checkin.questions && Array.isArray(checkin.questions) && checkin.questions.length > 0

      const newStatus = hasQuestions ? 'COMPLETED' : 'FAILED'

      await dailyCheckinRepository.closeStuck(checkin, newStatus)
      // The worker may have saved its result in the meantime.
      checkin = await dailyCheckinRepository.getByDate(userId, today)
    }
  }

  return checkin
})
