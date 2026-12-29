import { z } from 'zod'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import { WorkoutParser, type ParsedWorkoutStep } from '../../../../utils/workout-parser'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import { withIndoorFtp } from '../../../../../shared/indoor-ftp'
import { resolveWorkoutTargeting } from '../../../../../trigger/utils/workout-targeting'
import {
  computeStructuredWorkoutMetrics,
  hasRenderableStructure,
  normalizeStructuredWorkoutForPersistence
} from '../../../../utils/structured-workout-persistence'
import { normalizeStructuredStrengthWorkout } from '../../../../utils/strength-exercise-library'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot,
  validateStructuredWorkoutLimits
} from '../../../../../shared/structured-workout-contract'
import { unresolvedPaceMessage } from '../../../../utils/step-issue-message'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../utils/canonical-planned-workout-write'
import { hasActiveStructureGenerationRun } from '../../../../utils/structure-generation-run'
import { editedDescription } from '../../../../utils/workout-text-description'
import { moveMessagesWithSteps } from '../../../../utils/planned-workout-structure-sync'
import { athleteTakeoverFields } from '../../../../utils/planned-workout-takeover'
import { PUBLISHED_EVENT_TARGETS } from '../../../../utils/published-event'
import { isIntervalsEventId } from '../../../../utils/intervals'
import { refreshStoredFuelingPlans } from '../../../../utils/nutrition/refresh-stored-fueling'
import {
  resolvePreservedPlannedDurationSec,
  syncManualPlannedWorkoutStructureToIntervalsIfSynced
} from '../../../../utils/planned-workout-manual-structure-edit'

function structureChangedError() {
  return createError({
    statusCode: 409,
    message: 'This workout was changed after you opened it. Reload it before you save.',
    data: { code: 'structure_changed' }
  })
}

function hasEmptyRepeat(steps: ParsedWorkoutStep[]): boolean {
  return steps.some((step) => step.steps && (!step.steps.length || hasEmptyRepeat(step.steps)))
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  const userId = session.user.id

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Workout ID is required' })
  }

  const body = (await readBody(event)) ?? {}
  const {
    text,
    openedText,
    steps: providedSteps,
    exercises: providedExercises,
    blocks: providedBlocks,
    durationSec: providedDurationSec,
    tss: providedTss,
    tssEdited,
    structureRevision
  } = body

  if (
    typeof text !== 'string' &&
    !Array.isArray(providedSteps) &&
    !Array.isArray(providedExercises) &&
    !Array.isArray(providedBlocks)
  ) {
    throw createError({
      statusCode: 400,
      message: 'Structure text, steps array, exercises array, or blocks array is required'
    })
  }

  // Empty means that the load is calculated.
  const sentTss = providedTss == null || providedTss === '' ? null : Number(providedTss)
  if (sentTss !== null && !(Number.isFinite(sentTss) && sentTss >= 0)) {
    throw createError({ statusCode: 400, message: 'TSS must be zero or more' })
  }

  // Clients that do not know the revision (the mobile app, tabs opened before a release) omit it.
  if (structureRevision != null && !Number.isInteger(structureRevision)) {
    throw createError({ statusCode: 400, message: 'Invalid structure revision' })
  }

  // 1. Verify ownership
  const workout = await prisma.plannedWorkout.findUnique({
    where: { id },
    include: {
      user: {
        select: { ftp: true }
      },
      publishTargets: PUBLISHED_EVENT_TARGETS
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Planned workout not found' })
  }

  if (workout.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Access denied' })
  }

  if (await hasActiveStructureGenerationRun(id)) {
    throw createError({
      statusCode: 409,
      message:
        'Structure generation is still running for this workout. Wait for it to finish or regenerate before editing.'
    })
  }

  if (structureRevision != null && structureRevision !== workout.structureRevision) {
    throw structureChangedError()
  }

  // 2. Parse text to JSON or use provided steps
  const steps = Array.isArray(providedSteps)
    ? providedSteps
    : typeof text === 'string'
      ? WorkoutParser.parseIntervalsICU(text, { workoutType: workout.type || '' })
      : []
  let descriptionEdit: { description: string } | undefined
  if (typeof text === 'string' && !Array.isArray(providedSteps)) {
    const unreadLines = WorkoutParser.findUnreadIntervalLines(text, {
      workoutType: workout.type || '',
      knownText: workout.description,
      savesFreeText: typeof openedText === 'string'
    })
    if (unreadLines.length) {
      throw createError({
        statusCode: 400,
        message: `These lines of the text look like intervals but could not be read: ${unreadLines.join(', ')}. Write each step like "- 10m 60%".`,
        data: { lines: unreadLines }
      })
    }
    if (!steps.length && hasRenderableStructure(workout.structuredWorkout)) {
      throw createError({
        statusCode: 400,
        message: 'No steps were found in the text. Start each step with "-", such as "- 10m 60%".'
      })
    }
    if (hasEmptyRepeat(steps)) {
      throw createError({
        statusCode: 400,
        message:
          'A repeat such as 4x needs its steps on the lines below it, indented by two spaces.'
      })
    }
  }
  // Clients that do not send the text they started with cannot tell an edited description.
  if (typeof text === 'string' && typeof openedText === 'string') {
    const edit = editedDescription(workout.description, openedText, text)
    if (edit === 'changed') throw structureChangedError()
    descriptionEdit = edit
  }
  const isStrengthEdit = Array.isArray(providedExercises) || Array.isArray(providedBlocks)
  // Exercises replace the steps of an older structure, which would otherwise count a second time.
  const { steps: replacedSteps, ...storedStructure } = (workout.structuredWorkout || {}) as any
  // Blocks and exercises say the same, so a request with one of them replaces the stored other one.
  if (isStrengthEdit) {
    delete storedStructure.blocks
    delete storedStructure.exercises
  }
  const rawStrengthStructure = isStrengthEdit
    ? {
        ...storedStructure,
        ...(Array.isArray(providedBlocks) ? { blocks: providedBlocks } : {}),
        ...(Array.isArray(providedExercises) ? { exercises: providedExercises } : {})
      }
    : null

  const incomingStructure = rawStrengthStructure || { steps }
  const incomingLimitIssues = validateStructuredWorkoutLimits(incomingStructure)
  if (incomingLimitIssues.length > 0) {
    throw createError({
      statusCode: 400,
      message: incomingLimitIssues[0]!.message,
      data: { issues: incomingLimitIssues }
    })
  }

  let normalizedStrengthStructure: any = null
  if (rawStrengthStructure) {
    try {
      normalizedStrengthStructure = normalizeStructuredStrengthWorkout(rawStrengthStructure)
    } catch (error: any) {
      throw createError({
        statusCode: 400,
        message: error?.message || 'Invalid strength exercise payload'
      })
    }
  }

  const structuredWorkout = {
    ...storedStructure,
    ...(!isStrengthEdit && replacedSteps !== undefined ? { steps: replacedSteps } : {}),
    ...(Array.isArray(providedSteps) || typeof text === 'string' ? { steps } : {}),
    // What the athlete typed says itself how long a step is, also in a workout that was imported.
    ...(Array.isArray(providedSteps) || typeof text !== 'string' ? {} : { source: 'MANUAL_EDIT' }),
    ...(normalizedStrengthStructure || {})
  }
  const sportSettings = withIndoorFtp(
    await sportSettingsRepository.getForActivityType(userId, workout.type || ''),
    workout.type,
    (workout.user as any)?.ftp
  )
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(sportSettings)
  const refs = {
    ftp: Number(sportSettings?.ftp || (workout.user as any)?.ftp || 0),
    lthr: Number(sportSettings?.lthr || 0),
    maxHr: Number(sportSettings?.maxHr || 0),
    thresholdPace: Number(sportSettings?.thresholdPace || 0),
    hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
    powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
    paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
  }
  const normalized = normalizeStructuredWorkoutForPersistence(structuredWorkout, {
    refs,
    targetPolicy,
    targetFormatPolicy,
    workoutType: workout.type || '',
    manualEdit: { previous: workout.structuredWorkout }
  })
  const canonical = adaptStructuredWorkout(normalized, {
    source: 'MANUAL_EDIT',
    forceReadapt: true,
    zoneProfileSnapshot: createZoneProfileSnapshot(sportSettings)
  })
  if (!canonical || canonical.diagnostics?.length) {
    throw createError({
      statusCode: 422,
      message: unresolvedPaceMessage(canonical, canonical?.diagnostics),
      data: { diagnostics: canonical?.diagnostics || [] }
    })
  }
  const normalizedLimitIssues = validateStructuredWorkoutLimits(canonical)
  if (normalizedLimitIssues.length > 0) {
    throw createError({
      statusCode: 400,
      message: normalizedLimitIssues[0]!.message,
      data: { issues: normalizedLimitIssues }
    })
  }

  const fallbackOrder = targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>
  const preservePlannedDuration = resolvePreservedPlannedDurationSec({
    canonical,
    existingDurationSec: workout.durationSec,
    providedDurationSec,
    isStrengthStructure: Boolean(rawStrengthStructure),
    refs,
    fallbackOrder,
    workoutType: workout.type
  })

  // A load the athlete did not touch can be out of date: it changes without a new revision.
  const enteredTss = tssEdited === false ? workout.tss : sentTss
  // The editor always sends the load it shows. One that was calculated from the old exercises is
  // calculated again; any other is the athlete's own.
  const rated = storedStructure.loadRating?.tss
  const isCalculatedTss =
    enteredTss === workout.tss &&
    !storedStructure.isLoadHandSet &&
    (typeof rated === 'number'
      ? enteredTss === rated
      : // The load of a strength session used to be that of its sets, whatever its length.
        [workout.durationSec, null].some(
          (sessionDurationSec) =>
            enteredTss ===
            computeStructuredWorkoutMetrics(workout.structuredWorkout, {
              refs,
              fallbackOrder,
              workoutType: workout.type,
              sessionDurationSec
            }).tss
        ))
  const tssOverride =
    rawStrengthStructure && enteredTss !== null && !isCalculatedTss ? { tss: enteredTss } : {}

  // 3. Update DB
  const structure = moveMessagesWithSteps(workout.structuredWorkout, canonical)
  const persisted = await writeCanonicalPlannedWorkoutStructure({
    plannedWorkoutId: id,
    expectedStructureRevision: structureRevision ?? undefined,
    ...(descriptionEdit ? { expectedDescription: workout.description } : {}),
    source: 'MANUAL_EDIT',
    structure,
    zoneProfileSnapshot: canonical.zoneProfileSnapshot,
    syncStatus: workout.syncStatus,
    refs,
    fallbackOrder,
    workoutType: workout.type,
    preservePlannedDuration,
    // The strength editor sends the load itself; an emptied one is calculated again.
    handSetLoad: rawStrengthStructure ? 'recalculate' : 'keep',
    extra: {
      ...athleteTakeoverFields(workout),
      modifiedLocally: true,
      ...tssOverride,
      ...descriptionEdit
    }
  })
  if (persisted.stale) throw structureChangedError()
  const updatedWorkout = persisted.workout!
  await refreshStoredFuelingPlans(userId, [updatedWorkout.date], 'PlannedWorkoutStructure')

  const sync = await syncManualPlannedWorkoutStructureToIntervalsIfSynced({
    userId,
    plannedWorkoutId: id,
    priorSyncStatus: workout.syncStatus,
    updatedWorkout,
    canonical: structure,
    sportSettings,
    liveUserFtp: (workout.user as any)?.ftp
  })

  // Without a published event or a connection there is nothing to wait for.
  const isPending =
    sync.sync_status === 'PENDING' &&
    isIntervalsEventId(updatedWorkout.externalId) &&
    (await prisma.integration.count({ where: { userId, provider: 'intervals' } })) > 0

  return {
    success: true,
    syncStatus: sync.synced ? 'synced' : isPending ? 'pending' : 'local',
    workout: sync.synced
      ? await prisma.plannedWorkout.findUnique({ where: { id } })
      : updatedWorkout,
    intervals_synced: sync.synced
  }
})
