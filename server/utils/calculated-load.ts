import type { Prisma, Workout } from '@prisma/client'
import { prisma } from './db'

/** What a load is worked out from, as far as it is stored on the workout. */
const LOAD_INPUTS = [
  'durationSec',
  'type',
  'date',
  'averageHr',
  'normalizedPower',
  'ftp',
  'intensity',
  'trainingLoad',
  'hrLoad',
  'trimp'
] as const satisfies Array<keyof Workout>

type LoadInputs = Pick<Workout, (typeof LOAD_INPUTS)[number]>

/** Whether the same load would be worked out from both. */
export function hasSameLoadInputs(a: LoadInputs, b: LoadInputs) {
  return LOAD_INPUTS.every((field) => a[field]?.valueOf() === b[field]?.valueOf())
}

/**
 * Saves a load that was worked out from `workout`. Returns false, without saving anything, when the
 * load or the values it depends on were changed since that was read, such as by the athlete. An
 * entered load can equal our estimate: only `tssEstimate` and the edited fields tell them apart.
 */
export async function saveCalculatedLoad(
  workout: LoadInputs & Pick<Workout, 'id' | 'tss' | 'tssEstimate' | 'manuallyEditedFields'>,
  data: Prisma.WorkoutUpdateInput
): Promise<boolean> {
  const { id, tss, tssEstimate } = workout
  const inputs = Object.fromEntries(LOAD_INPUTS.map((field) => [field, workout[field]]))
  const manuallyEditedFields = { equals: workout.manuallyEditedFields }
  try {
    await prisma.workout.update({
      where: { ...inputs, id, tss, tssEstimate, manuallyEditedFields },
      data
    })
    return true
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    return false
  }
}
