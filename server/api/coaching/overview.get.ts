import { requireAuth } from '../../utils/auth-guard'
import { rejectWhileActingAsAthlete } from '../../utils/acting-as-athlete'
import { PLANNED_SESSION_WHERE } from '../../utils/planned-sessions'
import { coachingRepository } from '../../utils/repositories/coachingRepository'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { getWorkoutIcon } from '../../utils/activity-types'
import {
  formatDateUTC,
  getTimestampDateKey,
  getUserLocalDate,
  getUserTimezone
} from '../../utils/date'
import { toZonedTime } from 'date-fns-tz'
import { startOfWeek, endOfWeek, eachDayOfInterval, format, addHours } from 'date-fns'

defineRouteMeta({
  openAPI: {
    tags: ['Coaching'],
    summary: 'Get coaching overview',
    description:
      'Returns weekly compliance grid data and a combined activity feed for all coached athletes.',
    responses: {
      200: { description: 'Success' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const userAuth = await requireAuth(event, ['coaching:read'])
  rejectWhileActingAsAthlete(event.context?.session)
  const coachId = userAuth.id

  const [athleteRelationships, pendingRequests] = await Promise.all([
    coachingRepository.getAthletesForCoach(coachId),
    coachingRepository.getPendingCoachingRequestsForCoach(coachId)
  ])
  const pendingRequestCount = pendingRequests.length

  if (athleteRelationships.length === 0) {
    return {
      athletes: [],
      feed: [],
      weekDays: [],
      pendingRequestCount
    }
  }

  const athleteIds = athleteRelationships.map((rel) => rel.athlete.id)
  const timezone = await getUserTimezone(coachId)
  const now = new Date()
  const zonedNow = toZonedTime(now, timezone)
  const weekStartLocal = startOfWeek(zonedNow, { weekStartsOn: 1 })
  const weekEndLocal = endOfWeek(zonedNow, { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: weekStartLocal, end: weekEndLocal })
  const weekStartKey = format(weekStartLocal, 'yyyy-MM-dd')
  const weekEndKey = format(weekEndLocal, 'yyyy-MM-dd')
  const plannedStartDate = new Date(`${weekStartKey}T00:00:00.000Z`)
  const plannedEndDate = new Date(`${weekEndKey}T23:59:59.999Z`)

  const [allWorkouts, allPlanned] = await Promise.all([
    prisma.workout.findMany({
      where: {
        userId: { in: athleteIds },
        date: { gte: addHours(plannedStartDate, -24), lte: addHours(plannedEndDate, 24) },
        isDuplicate: false
      },
      select: {
        id: true,
        userId: true,
        date: true,
        type: true,
        title: true,
        durationSec: true,
        tss: true
      }
    }),
    prisma.plannedWorkout.findMany({
      where: {
        userId: { in: athleteIds },
        date: { gte: plannedStartDate, lte: plannedEndDate },
        completionStatus: { not: 'SKIPPED' },
        ...PLANNED_SESSION_WHERE
      },
      select: {
        id: true,
        userId: true,
        date: true,
        type: true,
        title: true,
        completed: true,
        completionStatus: true
      }
    })
  ])

  const workoutsByAthlete = Map.groupBy(allWorkouts, (w) => w.userId)
  const plansByAthlete = Map.groupBy(allPlanned, (p) => p.userId)
  const dayKeys = days.map((day) => format(day, 'yyyy-MM-dd'))
  const athletesWithCompliance = athleteRelationships.map((rel) => {
    const athlete = rel.athlete
    const athleteTimezone = athlete.timezone || 'UTC'
    const todayKey = formatDateUTC(getUserLocalDate(athleteTimezone, now))

    const workoutsByDay = Map.groupBy(workoutsByAthlete.get(athlete.id) ?? [], (w) =>
      getTimestampDateKey(w.date, athleteTimezone)
    )
    const plannedByDay = Map.groupBy(plansByAthlete.get(athlete.id) ?? [], (p) =>
      formatDateUTC(p.date)
    )
    const complianceDays = dayKeys.map((dayKey) => {
      const dayWorkouts = workoutsByDay.get(dayKey) ?? []
      const dayPlanned = plannedByDay.get(dayKey) ?? []

      let status = 'empty'
      if (dayPlanned.length > 0) {
        const allCompleted = dayPlanned.every((p) => p.completed)
        const someCompleted = dayPlanned.some((p) => p.completed)
        if (allCompleted) {
          status = 'completed'
        } else if (someCompleted || dayWorkouts.length > 0) {
          status = 'partially_completed'
        } else if (dayPlanned.every((p) => p.completionStatus === 'SKIPPED')) {
          status = 'skipped'
        } else {
          status = dayKey < todayKey ? 'missed' : 'planned'
        }
      } else if (dayWorkouts.length > 0) {
        status = 'unscheduled_completed'
      }

      return {
        date: new Date(`${dayKey}T00:00:00.000Z`),
        status,
        hasWorkout: dayWorkouts.length > 0,
        hasPlanned: dayPlanned.length > 0,
        workouts: dayWorkouts,
        planned: dayPlanned
      }
    })

    return {
      id: athlete.id,
      name: athlete.name,
      image: athlete.image,
      compliance: complianceDays,
      fullData: athlete
    }
  })

  const recentWorkouts = await workoutRepository.getForUsers(athleteIds, {
    limit: 20,
    orderBy: { date: 'desc' },
    select: {
      id: true,
      userId: true,
      date: true,
      title: true,
      type: true,
      durationSec: true,
      user: { select: { name: true, image: true } }
    }
  })

  const feed = recentWorkouts.map((w) => ({
    id: w.id,
    type: 'workout',
    athlete: {
      id: w.userId,
      name: (w as any).user?.name,
      image: (w as any).user?.image
    },
    date: w.date,
    title: w.title || 'Workout',
    activityType: w.type,
    icon: getWorkoutIcon(w.type || ''),
    description: `${Math.round(w.durationSec / 60)} min • ${w.type}`,
    link: `/coaching/calendar?athlete=${w.userId}`
  }))

  return {
    athletes: athletesWithCompliance,
    feed,
    weekDays: days.map((d) => ({
      label: format(d, 'EEE'),
      date: new Date(`${format(d, 'yyyy-MM-dd')}T00:00:00.000Z`)
    })),
    pendingRequestCount
  }
})
