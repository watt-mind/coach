import { isPlanLeg, planOfLeg } from '../../shared/multisport'
import { prisma } from './db'

type RecordedWorkout = {
  id: string
  type?: string | null
  plannedWorkout?: any
  planAdherence?: unknown
}

/**
 * The workout with its plan as this recording can be compared with it: a leg of a triathlon gets
 * its own part of the plan (see `planOfLeg`), and no comparison with the whole race. `explained`
 * adds to the description of the plan what was left out, for the AI.
 */
export async function withPlanOfLeg<T extends RecordedWorkout>(
  workout: T,
  options: { explained?: boolean } = {}
): Promise<{ workout: T; isPlanComparable: boolean }> {
  const { plannedWorkout } = workout
  if (!isPlanLeg(plannedWorkout, workout.type)) return { workout, isPlanComparable: true }

  const recordings = await prisma.workout.findMany({
    where: { plannedWorkoutId: plannedWorkout.id, isDuplicate: false },
    select: { id: true, type: true, date: true }
  })
  const { plan, isComparable, note } = planOfLeg(plannedWorkout, workout, recordings)
  const { description } = plannedWorkout
  return {
    workout: {
      ...workout,
      plannedWorkout: options.explained
        ? { ...plan, description: description ? `${note} Whole session: ${description}` : note }
        : plan,
      ...(!isComparable && 'planAdherence' in workout && { planAdherence: null })
    },
    isPlanComparable: isComparable
  }
}
