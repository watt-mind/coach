import type { Prisma, Workout } from '@prisma/client'
import { createError } from 'h3'
import { prisma } from '../db'
import { findSportProfile, thresholdProfile } from '../../../shared/sport-family'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { workoutRepository } from '../repositories/workoutRepository'
import { recalculateStressAfterDate } from '../calculate-workout-stress'
import { getTimestampDateKey, getUserTimezone } from '../date'
import { isNutritionTrackingEnabled } from '../nutrition/feature'
import { readIntervalsLoad } from '../intervals-loads'
import { discardPlanAdherence } from '../outdated-adherence'
import {
  fillPowerValues,
  hasPowerLoad,
  isDerivedTSS,
  normalizeTSS,
  recalculateDerivedTSS
} from '../normalize-tss'
import { publishLinkEvents, unlinkMovedWorkout } from '../planned-workout-linking'
import { changedWorkoutFields, hasEditedTss, isLoadPending, PENDING_LOAD } from '../workout-edits'
import { isFutureWorkoutDay, workoutValueError } from '../workout-values'
import { replacesAnalyzedNote } from '../../../shared/analysis-status'
import { getWorkoutFamily } from '../../../shared/cadence'
import { usesGeneralFtp } from '../workout-ftp'
import { getSessionRpe, getStressScore } from '../../../shared/training-load'
import { metabolicService } from './metabolicService'
import { queueRecordRebuild } from '../merged-records'
import { pbDetectionService, type RecordRebuild } from './pbDetectionService'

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

export type WorkoutEditOptions = {
  /** The load was typed in for this edit, not sent back with the others, so an equal one counts too. */
  isLoadEntered?: boolean
}

const SUBJECTIVE_FIELDS = ['rpe', 'feel', 'sessionRpe'] as const

const CALCULATED_FIELDS = {
  tss: true,
  tssEstimate: true,
  hrLoad: true,
  ftp: true,
  intensity: true,
  normalizedPower: true,
  manuallyEditedFields: true
} as const

/** What an edit is checked against and calculated from. A save needs them as they were read. */
const EDIT_INPUTS = [
  'type',
  'date',
  'durationSec',
  'distanceMeters',
  'elevationGain',
  'tss',
  'trainingLoad',
  'ftp',
  'rpe'
] as const satisfies Array<keyof Workout>

const MAX_SAVE_ATTEMPTS = 5

/**
 * Leaves out the values that the athlete did not change, which older pages send back too. Another
 * edit can have replaced them since the workout was read.
 */
function changedValues(
  workout: Workout,
  edit: WorkoutEdit,
  { isLoadEntered }: WorkoutEditOptions
): WorkoutEdit {
  const changedFields = changedWorkoutFields(workout, edit)
  const storedLoad = workout.tss ?? workout.trainingLoad ?? null
  const isLoadSentBack =
    !isLoadEntered &&
    !changedFields.includes('tss') &&
    [edit.tss, edit.trainingLoad].every((load) => load === undefined || load === storedLoad)

  return Object.fromEntries(
    Object.entries(edit).filter(([field, value]) => {
      if (value === undefined) return false
      if (field === 'tss' || field === 'trainingLoad') return !isLoadSentBack
      if (field === 'date') return changedFields.includes('date')
      return value !== workout[field as keyof WorkoutEdit]
    })
  ) as WorkoutEdit
}

/**
 * Saves an edit and adds its fields to the corrected ones, which the next calculation or sync then
 * leaves alone. Null, without saving anything, when the workout was changed meanwhile.
 */
async function saveEditedFields(
  workout: Workout,
  data: any,
  editedFields: string[],
  isLoadCleared: boolean,
  afterUpdate?: Parameters<typeof workoutRepository.update>[3]
) {
  const stored: string[] = workout.manuallyEditedFields ?? []
  const outdated = isLoadCleared ? [PENDING_LOAD, 'tss', 'trainingLoad'] : [PENDING_LOAD]
  const kept = stored.filter((field) => !outdated.includes(field))
  try {
    return await workoutRepository.update(
      workout.id,
      { ...data, manuallyEditedFields: [...new Set([...kept, ...editedFields])] },
      {
        ...Object.fromEntries(EDIT_INPUTS.map((field) => [field, workout[field]])),
        manuallyEditedFields: { equals: stored }
      },
      afterUpdate
    )
  } catch (error: any) {
    if (error?.code !== 'P2025') throw error
    return null
  }
}

/** Whether an edit changed what the comparison with the plan is based on. */
function changesComparison(before: Workout, after: Workout) {
  return (
    after.type !== before.type ||
    after.durationSec !== before.durationSec ||
    getStressScore(after) !== getStressScore(before) ||
    (after.distanceMeters || 0) !== (before.distanceMeters || 0)
  )
}

/** Whether an edit changed what the analysis describes. A new name or tag leaves it valid. */
function changesAnalysis(before: Workout, after: Workout) {
  return (
    changesComparison(before, after) ||
    after.date.getTime() !== before.date.getTime() ||
    (after.calories || 0) !== (before.calories || 0) ||
    after.rpe !== before.rpe ||
    after.feel !== before.feel ||
    (after.elevationGain || 0) !== (before.elevationGain || 0)
  )
}

async function changesRideProfile(userId: string, before: string | null, after: string) {
  if (!usesGeneralFtp(before) || !usesGeneralFtp(after)) return false
  const settings = await sportSettingsRepository.getByUserId(userId)
  const owner = (type: string | null) => {
    const profile = thresholdProfile(findSportProfile(settings, type), 'ftp')
    return profile?.ftp && !profile.isDefault ? profile.id : null
  }
  return owner(before) !== owner(after)
}

async function isOtherDay(userId: string, before: Date, after: Date) {
  const timezone = await getUserTimezone(userId)
  return getTimestampDateKey(before, timezone) !== getTimestampDateKey(after, timezone)
}

/**
 * Saves an athlete's corrections of a completed workout, from the editor or the chat, and brings
 * everything that depends on them up to date. `extra` holds other columns to save with them, and
 * `merge` works out those that depend on what is stored, from the locked row. Throws a 400 when
 * another edit was saved meanwhile and the values are impossible together with it.
 */
export async function editWorkout(
  userId: string,
  workout: Workout,
  edit: WorkoutEdit,
  extra: Record<string, any> = {},
  merge?: (stored: Workout) => Prisma.WorkoutUpdateInput,
  options: WorkoutEditOptions = {}
): Promise<Workout> {
  // The TSS wins over the training load, so a load that comes without one has to replace both.
  if (typeof edit.trainingLoad === 'number' && edit.tss == null) {
    edit = { ...edit, tss: edit.trainingLoad }
  }

  const changes = changedValues(workout, edit, options)
  // A new time on the stored day stays possible, also for a workout that is dated ahead already.
  if (changes.date && (await isOtherDay(userId, workout.date, changes.date))) {
    if (isFutureWorkoutDay(changes.date, await getUserTimezone(userId))) {
      throw createError({
        statusCode: 400,
        message: 'A workout cannot be logged for a future day.'
      })
    }
  }
  let current: Workout | null = workout
  for (let attempt = 0; current && attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const updated = await applyEdit(userId, current, changes, extra, merge, options)
    if (updated) return updated
    current = await prisma.workout.findUnique({ where: { id: workout.id } })
    const valueError = current && workoutValueError(changes, current)
    if (valueError) throw createError({ statusCode: 400, message: valueError })
  }
  throw new Error(`Workout ${workout.id} was deleted or kept changing while it was edited`)
}

/** Whether a cleared FTP is worked out again, which takes the recorded power and an FTP of the date. */
async function canFillFtp(workout: Workout) {
  return hasPowerLoad({ ...workout, ftp: null, intensity: null }).catch((err) => {
    console.error('[WorkoutUpdate] Failed to look up where the FTP comes from:', err)
    return false
  })
}

/** Null, without saving anything, when the workout was changed since it was read. */
async function applyEdit(
  userId: string,
  workout: Workout,
  edit: WorkoutEdit,
  extra: Record<string, any>,
  merge: ((stored: Workout) => Prisma.WorkoutUpdateInput) | undefined,
  options: WorkoutEditOptions
): Promise<Workout | null> {
  const updateData: any = { ...extra }
  for (const [field, value] of Object.entries(edit)) {
    if (value !== undefined) updateData[field] = value
  }

  // Session-RPE load follows an edit of either value. Without one, a provider's value stays.
  const durationSec = edit.durationSec ?? workout.durationSec
  const isEffortEdited =
    extra.rpe !== undefined && (extra.rpe !== workout.rpe || workout.sessionRpe == null)
  if (isEffortEdited || durationSec !== workout.durationSec) {
    const effort = extra.rpe === undefined ? workout.rpe : extra.rpe
    if (effort || isEffortEdited || !(durationSec > 0))
      updateData.sessionRpe = getSessionRpe(effort, durationSec)
  }

  const isLoadCleared =
    edit.tss === null ||
    (edit.trainingLoad === null && edit.tss === undefined && workout.tss === null)
  if (isLoadCleared) {
    // Clearing a correction gives the load back to the provider, or to our calculation.
    const raw = (workout.rawJson ?? {}) as Record<string, unknown>
    const hasProviderLoad =
      workout.source === 'intervals' && typeof raw.icu_training_load === 'number'
    const unedited = workout.manuallyEditedFields?.includes('trainingLoad')
      ? null
      : workout.trainingLoad
    updateData.tss = null
    updateData.trainingLoad = hasProviderLoad
      ? readIntervalsLoad(raw, 'icu_training_load')
      : unedited
  }

  // Without the mark, a load that equals our estimate would still count as one.
  const isEstimateEntered =
    Boolean(options.isLoadEntered) && typeof edit.tss === 'number' && !hasEditedTss(workout)
  if (isEstimateEntered) updateData.tssEstimate = null

  const editedFields = [
    ...changedWorkoutFields(workout, edit),
    ...(isEstimateEntered ? ['tss', 'trainingLoad'] : []),
    ...SUBJECTIVE_FIELDS.filter(
      (field) => updateData[field] !== undefined && updateData[field] !== workout[field]
    )
  ]

  if (
    workout.averageSpeed &&
    (editedFields.includes('distanceMeters') || editedFields.includes('durationSec'))
  ) {
    const meters = edit.distanceMeters === undefined ? workout.distanceMeters : edit.distanceMeters
    updateData.averageSpeed = meters && durationSec > 0 ? meters / durationSec : null
  }

  const hasProviderFtp = Boolean((workout.rawJson as Record<string, unknown> | null)?.icu_ftp)
  // A calculated FTP belongs to both the local day and the sport profile of the recording.
  const isFtpContextChanged =
    Boolean(workout.ftp) &&
    !hasProviderFtp &&
    usesGeneralFtp(updateData.type ?? workout.type) &&
    ((editedFields.includes('date') && (await isOtherDay(userId, workout.date, updateData.date))) ||
      (edit.type !== undefined && (await changesRideProfile(userId, workout.type, edit.type))))

  // A load of our own follows the values it was worked out from; an entered one or a provider's stays.
  // An earlier edit can have stopped before its load was worked out: this one makes up for it.
  const isLoadDerived =
    isLoadPending(workout) ||
    ((editedFields.includes('durationSec') ||
      editedFields.includes('type') ||
      isFtpContextChanged) &&
      (await isDerivedTSS(workout).catch((err) => {
        console.error('[WorkoutUpdate] Failed to look up where the load comes from:', err)
        return false
      })))
  const isLoadOutdated = isLoadDerived && !isLoadCleared && !editedFields.includes('tss')
  if (isLoadOutdated) {
    // Until it is worked out below: a request that stops before that leaves it to the next one.
    updateData.tssEstimate = workout.tss
    editedFields.push(PENDING_LOAD)
  }
  // An entered load hides where the FTP comes from, but no provider sent it (see `isFtpContextChanged`).
  const isFtpOutdated =
    isFtpContextChanged &&
    (isLoadDerived || (hasEditedTss(workout) && (await canFillFtp({ ...workout, ...updateData }))))
  if (isFtpOutdated) {
    // Cleared before they are worked out again, so that the FTP is looked up for the new date or sport.
    updateData.ftp = null
    updateData.intensity = null
  }
  if (
    workout.ftp &&
    !hasProviderFtp &&
    getWorkoutFamily(updateData.type ?? workout.type) !== getWorkoutFamily(workout.type)
  ) {
    // The FTP of another sport, stored by the last calculation. It must not reach other workouts
    // of the new sport either, also when the load itself stays.
    updateData.ftp = null
    updateData.intensity = null
  }

  // Records name the sport, date and climbing of their workout.
  let recordRebuild: RecordRebuild | undefined
  const isRecordEdited = ['type', 'date', 'elevationGain'].some((f) => editedFields.includes(f))
  // Together with the date: a repeated request would no longer see that the workout was moved.
  let unlinkedPlanId: string | null | undefined
  const timezone = editedFields.includes('date') ? await getUserTimezone(userId) : null
  // An update without values would only read the row, without the lock that `merge` counts on.
  if (merge) updateData.updatedAt = new Date()
  // The comparison and analysis go with the save: a repeated request would no longer see the change.
  const isResultInput = [
    'type',
    'durationSec',
    'distanceMeters',
    'tss',
    'calories',
    'rpe',
    'feel'
  ].some((f) => editedFields.includes(f))
  const isNoteEdited = extra.notes !== undefined
  let isComparisonDiscarded = false
  let isAnalysisChecked = false
  const updateTogether =
    isRecordEdited || isResultInput || isLoadCleared || isNoteEdited || merge
      ? async (updated: Workout, tx: Prisma.TransactionClient) => {
          if (merge) {
            const data = merge(updated)
            Object.assign(updated, await tx.workout.update({ where: { id: workout.id }, data }))
          }
          if (timezone && updated.plannedWorkoutId && !updated.isDuplicate) {
            const { id, date } = workout
            unlinkedPlanId = await unlinkMovedWorkout(tx, userId, id, date, timezone)
            if (unlinkedPlanId) updated.plannedWorkoutId = null
          }
          if (isRecordEdited) {
            recordRebuild = await pbDetectionService.updateForEdit(workout, updated, tx)
          }
          if (changesComparison(workout, updated)) {
            await discardPlanAdherence(workout.id, tx)
            isComparisonDiscarded = true
          }
          if (changesAnalysis(workout, updated)) {
            const isOutdated = await workoutRepository.markAnalysisOutdated(
              workout.id,
              undefined,
              tx
            )
            if (isOutdated) updated.aiAnalysisStatus = 'OUTDATED'
            isAnalysisChecked = true
          } else if (
            isNoteEdited &&
            // An analysis can have finished since the workout was read
            replacesAnalyzedNote({ ...workout, aiAnalyzedAt: updated.aiAnalyzedAt }, updated.notes)
          ) {
            // A run that is still working compares the note itself
            if (await workoutRepository.markAnalysisOutdated(workout.id, ['COMPLETED'], tx)) {
              updated.aiAnalysisStatus = 'OUTDATED'
            }
          }
        }
      : undefined

  const updatedWorkout =
    editedFields.length > 0 || isLoadCleared
      ? await saveEditedFields(workout, updateData, editedFields, isLoadCleared, updateTogether)
      : await workoutRepository.update(workout.id, updateData, undefined, updateTogether)

  if (!updatedWorkout) return null
  if (unlinkedPlanId) {
    await publishLinkEvents(userId, workout.id, unlinkedPlanId).catch((err) =>
      console.error('[WorkoutUpdate] Failed to announce the released plan:', err)
    )
  }

  if (isLoadCleared && workout.source !== 'manual') {
    try {
      updatedWorkout.tss = (await normalizeTSS(workout.id, userId)).tss
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to calculate the cleared load:', err)
    }
  }

  if (isLoadOutdated) {
    try {
      updatedWorkout.tss = (await recalculateDerivedTSS(workout.id, userId)).tss
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to recalculate the load:', err)
    }
  }

  if (isFtpOutdated && !isLoadOutdated) {
    try {
      await fillPowerValues(workout.id, userId)
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to look up the FTP after the edit:', err)
    }
  }

  if (isLoadCleared || isLoadOutdated || isFtpOutdated) {
    try {
      // The calculations above also store the values that a load comes from.
      const calculated = await prisma.workout.findUnique({
        where: { id: workout.id },
        select: CALCULATED_FIELDS
      })
      Object.assign(updatedWorkout, calculated)
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to read the calculated values:', err)
    }
  }

  if (recordRebuild) await queueRecordRebuild(userId, recordRebuild)

  // Both again for a load that was only calculated after the save
  if (!isAnalysisChecked && changesAnalysis(workout, updatedWorkout)) {
    try {
      if (await workoutRepository.markAnalysisOutdated(workout.id)) {
        updatedWorkout.aiAnalysisStatus = 'OUTDATED'
      }
    } catch (err) {
      console.error('[WorkoutUpdate] Failed to mark the analysis outdated:', err)
    }
  }

  if (!isComparisonDiscarded && changesComparison(workout, updatedWorkout)) {
    await discardPlanAdherence(workout.id)
  }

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
