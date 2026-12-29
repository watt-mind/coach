import { NOT_NOTE_WHERE } from '../../../utils/planned-sessions'
import { getServerSession } from '../../../utils/session'
import { getUserLocalDate } from '../../../utils/date'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { prisma } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.email) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
    select: { id: true, timezone: true }
  })

  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  // Get user's local "today" to ensure we show everything from today onwards
  // We use the user's timezone to determine the start of the day
  const today = getUserLocalDate(user.timezone ?? 'UTC')

  const open = {
    completed: false,
    completionStatus: { not: 'SKIPPED' },
    ...NOT_NOTE_WHERE
  }
  const query = {
    select: {
      id: true,
      date: true,
      title: true,
      description: true,
      type: true,
      durationSec: true,
      tss: true,
      trainingWeek: {
        select: {
          block: {
            select: {
              plan: {
                select: {
                  name: true,
                  goal: {
                    select: {
                      title: true
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // Next Up shows three sessions after today, which rest days can push past the first ten.
  const [listed, later] = await Promise.all([
    plannedWorkoutRepository.list(user.id, {
      ...query,
      startDate: today,
      limit: 10,
      where: open
    }),
    plannedWorkoutRepository.list(user.id, {
      ...query,
      limit: 3,
      where: {
        ...open,
        date: { gt: today },
        OR: [{ type: null }, { type: { not: 'Rest' } }]
      }
    })
  ])
  const listedIds = new Set(listed.map((w) => w.id))
  const workouts = [...listed, ...later.filter((w) => !listedIds.has(w.id))]

  // Map to a cleaner structure
  return {
    workouts: (workouts as any[]).map((w) => {
      const plan = w.trainingWeek?.block?.plan
      const planName = plan?.name || plan?.goal?.title || (plan ? 'Training Plan' : null)

      return {
        id: w.id,
        date: w.date,
        title: w.title,
        description: w.description,
        type: w.type,
        durationSec: w.durationSec,
        tss: w.tss,
        planName
      }
    })
  }
})
