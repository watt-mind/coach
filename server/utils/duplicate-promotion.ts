import type { Prisma, Workout } from '@prisma/client'
import { workoutRepository } from './repositories/workoutRepository'
import { attachStreamsToWorkouts } from './repositories/workoutStreamRepository'
import { findOwnEntries, handOverOrigin, mergeRecord, releaseTakenPlan } from './merge-record'
import { withdrawDetectedThresholds } from './detected-thresholds'
import { completeLinkedPlan } from './planned-workout-linking'
import {
  deduplicationService,
  findCorrectedLoad,
  findStoredPrimary
} from './services/deduplicationService'
import { lockUser } from './user-lock'
import { removeWorkoutNotices } from './workout-analysis-notification'
import { discardResultsWithoutRecording } from './workout-analysis-result'
import { EDITABLE_FIELDS, transferredPlanEdits } from './workout-edits'
import { getSessionRpe } from '../../shared/training-load'
import { isPossibleSpeed } from '../../shared/workout-limits'

type PlanLink = Pick<Workout, 'plannedWorkoutId' | 'manuallyEditedFields'> &
  Partial<Pick<Workout, 'autoLinkDisabledAt'>>

export function promotedPlan(survivor: PlanLink, previous: PlanLink) {
  // The own link of a copy does not count once the athlete unlinked the activity.
  const survivorPlanId = survivor.autoLinkDisabledAt ? null : survivor.plannedWorkoutId
  const manualPlan = (copy: PlanLink, planId: string | null) =>
    copy.manuallyEditedFields?.includes('plannedWorkoutId') ? planId : null
  const manualId =
    manualPlan(previous, previous.plannedWorkoutId) ?? manualPlan(survivor, survivorPlanId)
  return {
    plannedWorkoutId: manualId ?? survivorPlanId ?? previous.plannedWorkoutId,
    ...transferredPlanEdits(survivor.manuallyEditedFields, Boolean(manualId))
  }
}

/** When the original is going away, keep its corrections unless the copy has its own. */
function survivingEdits(copy: Workout, original: Workout) {
  // What was only logged goes with the deleted entry: only its corrections stay
  const load = original.manuallyEditedFields?.includes('tss')
    ? findCorrectedLoad(copy, [original])
    : null
  const fields = load?.manuallyEditedFields ?? copy.manuallyEditedFields ?? []
  const {
    data: entries,
    donors,
    isAnalyzed
  } = findOwnEntries(copy, [original], copy.manuallyEditedFields, { withLogged: false })
  const keys = [...EDITABLE_FIELDS, 'rpe', 'feel'] as const
  const edits: Partial<Pick<Workout, (typeof keys)[number] | 'averageSpeed' | 'sessionRpe'>> = {}
  for (const key of keys) {
    if (!(key in donors) && fields.includes(key)) continue
    if (!original.manuallyEditedFields?.includes(key)) continue
    if (original[key] !== undefined) Object.assign(edits, { [key]: original[key] })
  }
  let seconds = edits.durationSec ?? copy.durationSec
  if (edits.durationSec !== undefined || edits.distanceMeters !== undefined) {
    const meters = edits.distanceMeters === undefined ? copy.distanceMeters : edits.distanceMeters
    if (!isPossibleSpeed(edits.type ?? copy.type, meters, seconds)) {
      // A distance and a duration from different recordings can be impossible together.
      delete edits.distanceMeters
      delete edits.durationSec
      seconds = copy.durationSec
    } else if (copy.averageSpeed) {
      edits.averageSpeed = meters && seconds > 0 ? meters / seconds : null
    }
  }
  if (edits.rpe !== undefined || (edits.durationSec !== undefined && copy.rpe)) {
    edits.sessionRpe = getSessionRpe(edits.rpe === undefined ? copy.rpe : edits.rpe, seconds)
  }
  const inherited = keys.filter((key) => edits[key] !== undefined)
  const changed = Boolean(load) || inherited.some((key) => key !== 'title' && key !== 'description')
  const data =
    load || inherited.length
      ? { ...edits, ...load, manuallyEditedFields: [...new Set([...fields, ...inherited])] }
      : {}
  const { notes, notesUpdatedAt } = entries
  if (donors.notes) Object.assign(data, { notes, notesUpdatedAt })
  return { data, changed, hasLoad: Boolean(load), donors, isAnalyzed }
}

/**
 * A merge moves the recording and the exercises of a copy to the workout it keeps, and nothing
 * stores whose they were. So before that workout is deleted, each goes to the first of its copies
 * that has none. Returns the copies that got something. What was worked out for one that had no
 * recording or no exercises before is discarded.
 */
async function handOverRecordings(
  tx: Prisma.TransactionClient,
  workoutId: string,
  copyIds: string[]
): Promise<string[]> {
  if (copyIds.length === 0) return []
  const read = {
    where: { workoutId: { in: [workoutId, ...copyIds] } },
    select: { workoutId: true }
  }
  const findReceiver = (rows: { workoutId: string }[]) => {
    const owners = new Set(rows.map((row) => row.workoutId))
    return owners.has(workoutId) ? copyIds.find((id) => !owners.has(id)) : undefined
  }
  const where = { workoutId }

  const recordings = await tx.workoutStreamV2.findMany(read)
  const oldRecordings = await tx.workoutStream.findMany(read)
  const recording = findReceiver(recordings)
  if (recording) {
    await tx.workoutStreamV2.updateMany({ where, data: { workoutId: recording } })
  }
  const oldRecording = findReceiver(oldRecordings)
  if (oldRecording) {
    await tx.workoutStream.updateMany({ where, data: { workoutId: oldRecording } })
  }
  const exercises = findReceiver(await tx.workoutExercise.findMany(read))
  if (exercises) {
    await tx.workoutExercise.updateMany({ where, data: { workoutId: exercises } })
  }
  const recorded = new Set([...recordings, ...oldRecordings].map((row) => row.workoutId))
  const completed = [recording, oldRecording].filter((id) => id && !recorded.has(id))
  await discardResultsWithoutRecording(
    tx,
    [...new Set([...completed, exercises])].filter((id) => id !== undefined)
  )
  return [recording, oldRecording, exercises].filter((id) => id !== undefined)
}

/**
 * Before a visible workout is deleted, make its most complete copy visible in its place and link
 * the other copies to that one. A hidden workout can have copies of its own (CW-1397): these stay
 * hidden behind the visible workout at the end of its links. Where there is none, as in older data,
 * the best of them becomes visible. Returns the earliest date whose training load changes, or null
 * when it stays the same. What was detected in the workout and not accepted goes. The recording and the exercises stay with a copy that has none.
 * `onPromoted` gets the copy that became visible, or the visible one that got a recording: it can
 * hold records that the deleted workout did not, so the caller checks it for personal bests after
 * the commit, with the date of a copy that became visible. Call it before the transaction changes anything else.
 */
export async function promoteBestDuplicate(
  tx: Prisma.TransactionClient,
  { id, userId }: Pick<Workout, 'id' | 'userId'>,
  onPromoted?: (workoutId: string, shownOn?: Date) => void
): Promise<Date | null> {
  // A merge that ran since the caller read the workout can have changed its group.
  await lockUser(tx, userId)
  const workout = await tx.workout.findFirst({ where: { id, userId } })
  if (!workout) return null
  await removeWorkoutNotices(tx, userId, [workout.id])
  await withdrawDetectedThresholds(tx, userId, [id])
  if (workout.isDuplicate) {
    // Deleting it would clear their link, and then nothing would show them again.
    const primaryId = await findStoredPrimary(tx, workout.id)
    if (primaryId) {
      const siblings = await tx.workout.findMany({
        where: { userId, id: { not: workout.id }, duplicateOf: { in: [workout.id, primaryId] } },
        select: { id: true, duplicateOf: true }
      })
      const ownCopies = siblings.filter((copy) => copy.duplicateOf === workout.id)
      const otherCopies = siblings.filter((copy) => copy.duplicateOf !== workout.id)
      const receivers = await handOverRecordings(tx, workout.id, [
        ...ownCopies.map((copy) => copy.id),
        primaryId,
        ...otherCopies.map((copy) => copy.id)
      ])
      if (receivers.includes(primaryId)) onPromoted?.(primaryId)
      await tx.workout.updateMany({
        where: { userId, duplicateOf: workout.id },
        data: { duplicateOf: primaryId }
      })
      await handOverOrigin(tx, userId, workout.id, [primaryId, ...siblings.map(({ id }) => id)])
      return null
    }
  }

  const duplicates = await tx.workout.findMany({
    where: { userId, duplicateOf: workout.id },
    include: { exercises: true }
  })
  const hydrated = duplicates.length
    ? await attachStreamsToWorkouts(duplicates, { fields: [], tx, throwOnFailure: true })
    : []
  const ranked = deduplicationService.rankCopies(hydrated)
  const survivor = ranked[0]
  if (!survivor) return workout.isDuplicate ? null : workout.date

  await handOverRecordings(
    tx,
    workout.id,
    ranked.map((copy) => copy.id)
  )
  Object.assign(survivor, await releaseTakenPlan(tx, userId, survivor, [workout.id]))
  const { data: edits, changed, hasLoad, donors, isAnalyzed } = survivingEdits(survivor, workout)
  const link = promotedPlan({ ...survivor, ...edits }, workout)
  const written = { ...edits, ...link }
  // The deleted workout can have got these from another copy, which can still be separated
  const record = mergeRecord(survivor, written, {
    load: hasLoad ? workout : undefined,
    plan: link.plannedWorkoutId !== survivor.plannedWorkoutId ? workout : undefined,
    entries: donors
  })
  if (changed) await discardResultsWithoutRecording(tx, [survivor.id])
  await tx.workout.update({
    where: { id: survivor.id, userId },
    data: {
      isDuplicate: false,
      duplicateOf: null,
      ...written,
      ...record
    }
  })
  if (isAnalyzed) await workoutRepository.markAnalysisOutdated(survivor.id, undefined, tx)
  await completeLinkedPlan(tx, link.plannedWorkoutId)
  await tx.workout.updateMany({
    where: { userId, id: { in: ranked.slice(1).map((copy) => copy.id) } },
    data: { isDuplicate: true, duplicateOf: survivor.id }
  })
  await handOverOrigin(
    tx,
    userId,
    workout.id,
    ranked.map((copy) => copy.id)
  )
  onPromoted?.(survivor.id, survivor.date)
  return survivor.date < workout.date ? survivor.date : workout.date
}
