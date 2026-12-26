import { defineEventHandler, getQuery } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { NOT_COMPLETED } from '../../../utils/plan-logic'
import { plannedWorkoutRepository } from '../../../utils/repositories/plannedWorkoutRepository'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import {
  buildWatchWorkout,
  type WatchWorkout,
  type WatchWorkoutSource
} from '../../../utils/watch-workout'

const MAX_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

defineRouteMeta({
  openAPI: {
    tags: ['Planned Workouts'],
    summary: 'List planned workouts for a watch',
    description:
      'Returns the planned workouts that are still to do, with their steps grouped in repeating blocks and every target resolved to watts, bpm, m/s or rpm. Rest days and notes are left out.',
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

function parseDay(value: unknown, name: string): Date {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(`${value}T00:00:00.000Z`) : null
  if (!day || Number.isNaN(day.getTime())) {
    throw createError({ statusCode: 400, message: `${name} must be a date like 2026-01-31.` })
  }
  return day
}

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event, ['workout:read'])
  const query = getQuery(event)
  const startDate = parseDay(query.start, 'start')
  const endDate = parseDay(query.end, 'end')
  const days = (endDate.getTime() - startDate.getTime()) / DAY_MS
  if (days < 0 || days > MAX_DAYS) {
    throw createError({ statusCode: 400, message: `Choose at most ${MAX_DAYS} days.` })
  }

  const [planned, user] = await Promise.all([
    plannedWorkoutRepository.list(userId, {
      startDate,
      endDate,
      where: { AND: [NOT_COMPLETED, { completionStatus: { not: 'SKIPPED' } }] },
      select: {
        id: true,
        date: true,
        title: true,
        description: true,
        type: true,
        category: true,
        durationSec: true,
        distanceMeters: true,
        structuredWorkout: true,
        lastGenerationSettingsSnapshot: true,
        createdFromSettingsSnapshot: true
      }
    }) as unknown as Promise<WatchWorkoutSource[]>,
    prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } })
  ])

  const settingsByType = new Map<string, any>()
  for (const type of new Set(planned.map((workout) => workout.type || ''))) {
    settingsByType.set(type, await sportSettingsRepository.getForActivityType(userId, type))
  }

  const workouts = planned
    .map((workout) =>
      buildWatchWorkout(workout, {
        liveSportSettings: settingsByType.get(workout.type || ''),
        liveUserFtp: user?.ftp
      })
    )
    .filter((workout): workout is WatchWorkout => workout !== null)

  return { workouts }
})
