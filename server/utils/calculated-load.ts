import type { Prisma, Workout } from '@prisma/client'
import { prisma } from './db'

/**
 * Saves a load that was worked out from `workout`. Returns false, without saving anything, when the
 * load or the values it depends on were changed since that was read, such as by the athlete. An
 * entered load can equal our estimate: only `tssEstimate` and the edited fields tell them apart.
 */
export async function saveCalculatedLoad(
  workout: Pick<
    Workout,
    'id' | 'tss' | 'tssEstimate' | 'manuallyEditedFields' | 'durationSec' | 'type' | 'date'
  >,
  data: Prisma.WorkoutUpdateInput
): Promise<boolean> {
  const { id, tss, tssEstimate, durationSec, type, date } = workout
  const manuallyEditedFields = { equals: workout.manuallyEditedFields }
  try {
    await prisma.workout.update({
      where: { id, tss, tssEstimate, manuallyEditedFields, durationSec, type, date },
      data
    })
    return true
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    return false
  }
}
