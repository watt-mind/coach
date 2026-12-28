import { defineEventHandler, getQuery } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { isIntervalsEventId } from '../../../utils/intervals'
import { NOT_COMPLETED } from '../../../utils/plan-logic'
import { NOT_NOTE_WHERE } from '../../../utils/planned-sessions'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'

function parseDateOnlyUtcStart(value: string) {
  const dateOnly = value.slice(0, 10)
  const parsed = new Date(`${dateOnly}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) {
    throw createError({ statusCode: 400, message: `Invalid start date: ${value}` })
  }
  return parsed
}

function parseDateOnlyUtcEnd(value: string) {
  const dateOnly = value.slice(0, 10)
  const parsed = new Date(`${dateOnly}T23:59:59.999Z`)
  if (Number.isNaN(parsed.getTime())) {
    throw createError({ statusCode: 400, message: `Invalid end date: ${value}` })
  }
  return parsed
}

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'List the open planned workouts of a date range',
    description:
      'Returns the planned workouts that are neither completed (by status or by a recorded activity) nor skipped, without notes. `source` is `intervals` for sessions that are on Intervals.icu, else `manual`.',
    inputSchema: [
      {
        name: 'start',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'date' }
      },
      {
        name: 'end',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'date' }
      }
    ],
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid date range' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event, ['workout:read'])
  const query = getQuery(event)

  if (!query.start || !query.end) {
    throw createError({ statusCode: 400, message: 'start and end are required' })
  }

  const startDate = parseDateOnlyUtcStart(String(query.start))
  const endDate = parseDateOnlyUtcEnd(String(query.end))

  const workouts = await plannedWorkoutRepository.list(userId, {
    startDate,
    endDate,
    where: { AND: [NOT_COMPLETED, { completionStatus: { not: 'SKIPPED' } }, NOT_NOTE_WHERE] },
    select: {
      id: true,
      date: true,
      title: true,
      type: true,
      durationSec: true,
      tss: true,
      externalId: true,
      syncStatus: true
    }
  })

  return {
    workouts: (workouts as any[]).map((workout) => ({
      id: workout.id,
      date: workout.date,
      title: workout.title,
      type: workout.type,
      durationSec: workout.durationSec,
      tss: workout.tss,
      // Sessions made here have an id of their own until Intervals.icu gives them its number.
      source: isIntervalsEventId(workout.externalId) ? 'intervals' : 'manual',
      syncStatus: workout.syncStatus
    }))
  }
})
