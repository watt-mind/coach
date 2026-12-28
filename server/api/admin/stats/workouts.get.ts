import { defineEventHandler, createError } from 'h3'
import { getServerSession } from '../../../utils/session'
import { workoutTssSql } from '../../../utils/workout-load-sql'
import { prisma } from '../../../utils/db'

interface WorkoutSummaryRow {
  daily: { date: string; type: string; count: number }[] | null
  total_all: bigint
  duplicates: bigint
  total_workouts: bigint
  total_distance: number
  total_duration: number
  total_tss: number
  total_kj: number
  analyzed: bigint
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const now = new Date()
  const start = new Date(now)
  start.setUTCHours(0, 0, 0, 0)
  start.setUTCDate(start.getUTCDate() - 29)

  const [workoutsByType, workoutsBySource, summaryRows] = await Promise.all([
    prisma.workout.groupBy({
      by: ['type'],
      where: { isDuplicate: false },
      _count: { id: true }
    }),
    prisma.workout.groupBy({
      by: ['source'],
      where: { isDuplicate: false },
      _count: { id: true }
    }),
    // Include ingestion in the existing summary scan. Workout.date cannot bound backdated imports.
    prisma.$queryRaw<WorkoutSummaryRow[]>`
      WITH buckets AS (
      SELECT CASE WHEN "createdAt" >= ${start} AND "createdAt" <= ${now}
                  THEN DATE("createdAt") END AS day,
        COALESCE("type", 'Unknown') AS sport,
        COUNT(*)::bigint AS total_all,
        COUNT(*) FILTER (WHERE "isDuplicate" = true)::bigint AS duplicates,
        COUNT(*) FILTER (WHERE "isDuplicate" = false)::bigint AS total_workouts,
        COALESCE(SUM("distanceMeters") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_distance,
        COALESCE(SUM("durationSec") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_duration,
        COALESCE(SUM(${workoutTssSql}) FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_tss,
        COALESCE(SUM("kilojoules") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_kj,
        COUNT(*) FILTER (WHERE "isDuplicate" = false AND "aiAnalysisStatus" = 'COMPLETED')::bigint AS analyzed
      FROM "Workout"
      GROUP BY day, sport
      )
      SELECT SUM(total_all)::bigint AS total_all, SUM(duplicates)::bigint AS duplicates,
        SUM(total_workouts)::bigint AS total_workouts, SUM(total_distance) AS total_distance,
        SUM(total_duration) AS total_duration, SUM(total_tss) AS total_tss, SUM(total_kj) AS total_kj,
        SUM(analyzed)::bigint AS analyzed,
        jsonb_agg(jsonb_build_object('date', day, 'type', sport, 'count', total_workouts))
          FILTER (WHERE day IS NOT NULL AND total_workouts > 0) AS daily
      FROM buckets
    `
  ])

  const summary = summaryRows[0]
  const daily = summary?.daily ?? []
  const counts = new Map(daily.map((row) => [`${row.date}:${row.type}`, row.count]))
  const types = [...new Set(daily.map((row) => row.type))].sort()
  const days = Array.from({ length: 30 }, (_, i) =>
    new Date(+start + i * 86400000).toISOString().slice(0, 10)
  )
  const workoutsByDay = days.flatMap((date) =>
    types.map((type) => ({ date, type, count: counts.get(`${date}:${type}`) ?? 0 }))
  )
  const totalAll = Number(summary?.total_all || 0)
  const duplicateCount = Number(summary?.duplicates || 0)
  const totalWorkouts = Number(summary?.total_workouts || 0)
  const totalDistanceMeters = Number(summary?.total_distance || 0)
  const totalDurationSec = Number(summary?.total_duration || 0)
  const totalTss = Number(summary?.total_tss || 0)
  const totalKj = Number(summary?.total_kj || 0)
  const aiAnalysisCount = Number(summary?.analyzed || 0)

  return {
    days,
    workoutsByDay,
    workoutsByType: workoutsByType
      .map((t) => ({ type: t.type || 'Unknown', count: t._count.id }))
      .sort((a, b) => b.count - a.count),
    workoutsBySource: workoutsBySource
      .map((s) => ({ source: s.source, count: s._count.id }))
      .sort((a, b) => b.count - a.count),
    duplicates: {
      total: totalAll,
      duplicates: duplicateCount
    },
    global: {
      totalWorkouts,
      totalDistanceKm: totalDistanceMeters / 1000,
      totalDurationHours: totalDurationSec / 3600,
      totalTss,
      totalKj
    },
    aiCoverage: {
      total: totalWorkouts,
      analyzed: aiAnalysisCount,
      percentage: totalWorkouts > 0 ? (aiAnalysisCount / totalWorkouts) * 100 : 0
    }
  }
})
