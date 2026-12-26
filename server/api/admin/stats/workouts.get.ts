import { defineEventHandler, createError } from 'h3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'

interface WorkoutSummaryRow {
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
  const thirtyDaysAgo = new Date(now)
  thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30)

  const [workoutsByDayRaw, workoutsByType, workoutsBySource, summaryRows] = await Promise.all([
    // 1. Canonical Workouts by Day and Type (last 30 days, bounded by now)
    prisma.$queryRaw<{ date: string; type: string | null; count: bigint }[]>`
      SELECT DATE("date") as date, "type", COUNT(*) as count
      FROM "Workout"
      WHERE "isDuplicate" = false
        AND "date" >= ${thirtyDaysAgo}
        AND "date" <= ${now}
      GROUP BY DATE("date"), "type"
      ORDER BY date ASC
    `,
    // 2. Canonical Workouts by Type
    prisma.workout.groupBy({
      by: ['type'],
      where: { isDuplicate: false },
      _count: { id: true }
    }),
    // 3. Canonical Workouts by Source
    prisma.workout.groupBy({
      by: ['source'],
      where: { isDuplicate: false },
      _count: { id: true }
    }),
    // 4. Single-pass Duplicate, Global Aggregate, and AI Coverage summary
    prisma.$queryRaw<WorkoutSummaryRow[]>`
      SELECT
        COUNT(*)::bigint AS total_all,
        COUNT(*) FILTER (WHERE "isDuplicate" = true)::bigint AS duplicates,
        COUNT(*) FILTER (WHERE "isDuplicate" = false)::bigint AS total_workouts,
        COALESCE(SUM("distanceMeters") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_distance,
        COALESCE(SUM("durationSec") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_duration,
        COALESCE(SUM("tss") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_tss,
        COALESCE(SUM("kilojoules") FILTER (WHERE "isDuplicate" = false), 0)::double precision AS total_kj,
        COUNT(*) FILTER (WHERE "isDuplicate" = false AND "aiAnalysisStatus" = 'COMPLETED')::bigint AS analyzed
      FROM "Workout"
    `
  ])

  const workoutsByDay = workoutsByDayRaw.map((row) => ({
    date: new Date(row.date).toISOString().split('T')[0],
    type: row.type || 'Unknown',
    count: Number(row.count)
  }))

  const summary = summaryRows[0]
  const totalAll = Number(summary?.total_all || 0)
  const duplicateCount = Number(summary?.duplicates || 0)
  const totalWorkouts = Number(summary?.total_workouts || 0)
  const totalDistanceMeters = Number(summary?.total_distance || 0)
  const totalDurationSec = Number(summary?.total_duration || 0)
  const totalTss = Number(summary?.total_tss || 0)
  const totalKj = Number(summary?.total_kj || 0)
  const aiAnalysisCount = Number(summary?.analyzed || 0)

  return {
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
