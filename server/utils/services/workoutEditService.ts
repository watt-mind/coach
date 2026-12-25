import type { Workout } from '@prisma/client'
import { prisma } from '../db'
import { workoutRepository } from '../repositories/workoutRepository'
import { recalculateStressAfterDate } from '../calculate-workout-stress'
import { isNutritionTrackingEnabled } from '../nutrition/feature'
import { discardPlanAdherence } from '../outdated-adherence'
import { normalizeTSS } from '../normalize-tss'
import { changedWorkoutFields, isSessionRpeSetByHand } from '../workout-edits'
import { getSessionRpe, getStressScore } from '../../../shared/training-load'
import { metabolicService } from './metabolicService'
import { pbDetectionService, sportCategory } from './pbDetectionService'

/** The recorded values an athlete can correct. A missing one stays, null clears it. */
export type WorkoutEdit = {
  title?: string
  type?: string
  date?: Date
  description?: string | null
  durationSec?: number
  distanceMeters?: number | null
  trainingLoad?: number | null
  tss?: number | null
  calories?: number | null
  elevationGain?: number | null
}

const SUBJECTIVE_FIELDS = ['rpe', 'feel', 'sessionRpe'] as const

/**
 * Saves an athlete's corrections of a completed workout, from the editor or the chat, and brings
 * everything that depends on them up to date. `extra` holds other columns to save with them.
 */
export async function editWorkout(
  userId: string,
  workout: Workout,
  edit: WorkoutEdit,
  extra: Record<string, any> = {}
) {
  // The TSS wins over the training load, so a load that comes alone has to replace both.
  if (typeof edit.trainingLoad === 'number' && edit.tss === undefined) {
    edit = { ...edit, tss: edit.trainingLoad }
  }

  const updateData: any = { ...extra }
  for (const [field, value] of Object.entries(edit)) {
    if (value !== undefined) updateData[field] = value
  }

  // Session-RPE load follows an edit of either value. Without one, a provider's value stays.
  const durationSec = edit.durationSec ?? workout.durationSec
  const isEffortEdited =
    extra.rpe !== undefined && (extra.rpe !== workout.rpe || workout.sessionRpe == null)
  const isDurationEdited = durationSec !== workout.durationSec && !isSessionRpeSetByHand(workout)
  if (extra.sessionRpe === undefined && (isEffortEdited || isDurationEdited)) {
    const effort = extra.rpe ?? workout.rpe
    if (effort || !(durationSec > 0)) updateData.sessionRpe = getSessionRpe(effort, durationSec)
  }

  let storedEdits: string[] = workout.manuallyEditedFields ?? []
  const isLoadCleared =
    (edit.tss === null && !edit.trainingLoad) ||
    (edit.trainingLoad === null && edit.tss === undefined && workout.tss === null)
  if (isLoadCleared) {
    // Clearing a correction gives the load back to the provider, or to our calculation.
    const raw = workout.rawJson as { icu_training_load?: unknown } | null
    const providerLoad = workout.source === 'intervals' ? raw?.icu_training_load : null
    const unedited = storedEdits.includes('trainingLoad') ? null : workout.trainingLoad
    updateData.tss = null
    updateData.trainingLoad = typeof providerLoad === 'number' ? providerLoad : unedited
    storedEdits = storedEdits.filter((field) => field !== 'tss' && field !== 'trainingLoad')
  }

  const editedFields = [
    ...changedWorkoutFields(workout, edit),
    ...SUBJECTIVE_FIELDS.filter(
      (field) => updateData[field] !== undefined && updateData[field] !== workout[field]
    )
  ]
  if (editedFields.length > 0 || isLoadCleared) {
    updateData.manuallyEditedFields = [...new Set([...storedEdits, ...editedFields])]
  }

  const updatedWorkout = await workoutRepository.update(workout.id, updateData)

  if (isLoadCleared && workout.source !== 'manual') {
    try {
      updatedWorkout.tss = (await normalizeTSS(workout.id, userId)).tss
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to calculate the cleared load:', err)
    }
  }

  const isOtherSport = sportCategory(updatedWorkout.type) !== sportCategory(workout.type)
  if (!workout.isDuplicate && (isOtherSport || editedFields.includes('elevationGain'))) {
    await pbDetectionService.reconcileWorkout(userId, workout.id)
  }

  // Renaming or retagging leaves the analysis valid; the recorded numbers do not.
  const analysisInputsChanged =
    updatedWorkout.type !== workout.type ||
    updatedWorkout.date.getTime() !== workout.date.getTime() ||
    updatedWorkout.durationSec !== workout.durationSec ||
    getStressScore(updatedWorkout) !== getStressScore(workout) ||
    (updatedWorkout.distanceMeters || 0) !== (workout.distanceMeters || 0) ||
    (updatedWorkout.calories || 0) !== (workout.calories || 0) ||
    (updatedWorkout.elevationGain || 0) !== (workout.elevationGain || 0)
  if (analysisInputsChanged) {
    try {
      if (await workoutRepository.markAnalysisOutdated(workout.id)) {
        updatedWorkout.aiAnalysisStatus = 'OUTDATED'
      }
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to mark the analysis outdated:', err)
    }
  }

  const adherenceInputsChanged =
    updatedWorkout.type !== workout.type ||
    updatedWorkout.durationSec !== workout.durationSec ||
    getStressScore(updatedWorkout) !== getStressScore(workout) ||
    (updatedWorkout.distanceMeters || 0) !== (workout.distanceMeters || 0)
  if (adherenceInputsChanged) await discardPlanAdherence(workout.id)

  // Fitness and fatigue depend on the date and load of every non-duplicate workout
  const dateChanged = updatedWorkout.date.getTime() !== workout.date.getTime()
  if (
    !workout.isDuplicate &&
    (dateChanged || getStressScore(updatedWorkout) !== getStressScore(workout))
  ) {
    try {
      const earliestDate = updatedWorkout.date < workout.date ? updatedWorkout.date : workout.date
      await recalculateStressAfterDate(userId, earliestDate)

      const loads = await prisma.workout.findUnique({
        where: { id: workout.id },
        select: { ctl: true, atl: true }
      })
      Object.assign(updatedWorkout, loads)
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to recalculate training load:', err)
    }
  }

  // If type, date, load or energy (calories, duration) changed, recalculate fueling plans
  const isMoved = edit.date !== undefined && edit.date.getTime() !== workout.date.getTime()
  const hasCriticalChange =
    isMoved ||
    (edit.type && edit.type !== workout.type) ||
    (['calories', 'durationSec', 'trainingLoad', 'tss'] as const).some(
      (field) => edit[field] !== undefined && edit[field] !== workout[field]
    )

  if (hasCriticalChange) {
    try {
      if (await isNutritionTrackingEnabled(userId)) {
        await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
        if (isMoved) await metabolicService.refreshFuelingPlanForWorkout(userId, edit.date!)
      }
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to trigger fueling regeneration:', err)
    }
  }

  return updatedWorkout
}
