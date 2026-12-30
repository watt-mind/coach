import {
  workoutStreamRepository,
  type NormalizedStream,
  type WorkoutStreamSeriesField
} from '../repositories/workoutStreamRepository'

// Keep only the chart points between reads. Twelve long rides decoded together
// held up other requests for over 100 ms.
const BATCH_SIZE = 6

export async function mapComparisonSeries<T extends { id: string }, R>(
  workoutIds: string[],
  workouts: T[],
  fields: WorkoutStreamSeriesField[],
  project: (workout: T, streams: NormalizedStream | null) => R | null
): Promise<R[]> {
  const byId = new Map(workouts.map((workout) => [workout.id, workout]))
  const result: R[] = []
  for (let start = 0; start < workoutIds.length; start += BATCH_SIZE) {
    const ids = workoutIds.slice(start, start + BATCH_SIZE)
    const streams = await workoutStreamRepository.findSeriesByWorkoutIds(ids, fields, {
      numericJson: true
    })
    for (const id of ids) {
      const workout = byId.get(id)
      if (!workout) continue
      const series = project(workout, streams.get(id) ?? null)
      if (series !== null) result.push(series)
    }
  }
  return result
}
