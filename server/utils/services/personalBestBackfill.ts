import { prisma } from '../db'
import { pbDetectionService } from './pbDetectionService'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'

/**
 * One-time backfill of personal bests from historical workout streams.
 *
 * Marks the user as backfilled even when they have no workouts yet, because newly synced
 * workouts detect personal bests inline on stream upsert and repeated empty scans would
 * otherwise re-enqueue on every profile load.
 */
export async function backfillPersonalBestsForUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { personalBestsBackfilledAt: true }
  })

  if (!user || user.personalBestsBackfilledAt) {
    return { skipped: true, workoutCount: 0 }
  }

  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      isDuplicate: false,
      OR: [{ streams: { isNot: null } }, { streamsV2: { isNot: null } }]
    },
    orderBy: { date: 'asc' },
    select: {
      id: true,
      userId: true,
      type: true,
      date: true,
      elevationGain: true,
      averageHr: true,
      averageCadence: true,
      maxHr: true,
      maxCadence: true
    }
  })

  if (workouts.length > 0) {
    // detectPBs reads only these series. Fetching more for a whole history is slow (CW-224).
    const streams = await workoutStreamRepository.findSeriesByWorkoutIds(
      workouts.map((workout) => workout.id),
      ['time', 'watts', 'distance']
    )

    for (const workout of workouts) {
      const workoutStreams = streams.get(workout.id)
      if (!workoutStreams) continue
      await pbDetectionService.detectPBs({ ...workout, streams: workoutStreams }, prisma)
    }
  }

  await prisma.user.update({
    where: { id: userId },
    data: { personalBestsBackfilledAt: new Date() }
  })

  return { skipped: false, workoutCount: workouts.length }
}
