import { plannedWorkoutRepository } from '../repositories/plannedWorkoutRepository'
import { formatDateUTC } from '../date'

const MAX_ISSUES = 5
const MAX_ISSUE_CHARS = 300

/**
 * Why the arguments of a call were not accepted, in the words of the tool's schema, or null for any
 * other error. It leaves out the arguments themselves, which the message of the error repeats.
 */
export function describeInvalidInput(error: any): string | null {
  if (error?.name !== 'AI_InvalidToolInputError') return null
  for (let cause = error.cause; cause; cause = cause.cause) {
    if (!Array.isArray(cause.issues)) continue
    const issues: string[] = cause.issues.map(({ path, message }: any) =>
      [path?.join('.'), message].filter(Boolean).join(': ').slice(0, MAX_ISSUE_CHARS)
    )
    return [...new Set(issues)].slice(0, MAX_ISSUES).join('; ')
  }
  return 'The arguments could not be read.'
}

/** The argument with the new schedule of each tool that has to name the current one. */
const MOVES: Record<string, string[]> = {
  update_planned_workout: ['date', 'time_of_day'],
  reschedule_planned_workout: ['new_date', 'new_time_of_day']
}

/**
 * The arguments of a move with the start time that the model left out because the workout has none.
 * Null when that is not what is wrong: a start time that exists has to come from the model, as proof
 * that it knows the current schedule.
 */
export async function addMissingStartTime(
  userId: string,
  { toolName, input }: { toolName: string; input: string }
): Promise<string | null> {
  try {
    const args = JSON.parse(input)
    const { workout_id, current_date, current_time_of_day } = args
    if (
      !MOVES[toolName]?.some((key) => args[key] !== undefined) ||
      current_time_of_day !== undefined ||
      typeof workout_id !== 'string' ||
      typeof current_date !== 'string'
    ) {
      return null
    }
    const workout = await plannedWorkoutRepository.getById(workout_id, userId, {
      select: { date: true, startTime: true }
    })
    if (!workout || workout.startTime || formatDateUTC(workout.date) !== current_date) return null
    return JSON.stringify({ ...args, current_time_of_day: '' })
  } catch {
    // The model gets the original error and can correct the call itself.
    return null
  }
}
