import './init'
import { importedZoneTimes } from '../server/utils/recording-zones'
import { logger, task } from '@trigger.dev/sdk/v3'
import { registerTaskHandler } from '../server/utils/task-registry'
import { userIngestionQueue } from './queues'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../server/utils/repositories/workoutStreamRepository'
import {
  parseFitFile,
  normalizeFitSession,
  extractFitStreams,
  reconstructSessionFromRecords,
  extractFitExtrasMeta,
  splitFitSessions,
  completeFitSession,
  fitSessionDuration,
  type FitData
} from '../server/utils/fit'
import { findPauses, toActiveTimes, withSessionStarts } from '../server/utils/fit-clock'
import {
  clearReplacedSummary,
  mergeRefreshedStreams,
  mergeRefreshedSummary,
  powerReadingsAfterRefresh
} from '../server/utils/workout-refresh'
import { keepStatedValues, omitUnstatedSessionTotals } from '../server/utils/fit-session-totals'
import { normalizeWahooSport } from '../server/utils/activity-mapping'
import { restoreWahooIdentity } from '../server/utils/wahoo-identity'
import { saveWahooSummary } from '../server/utils/wahoo-summary'
import {
  beginFitFileReplacement,
  finishFitFileReplacement,
  markFitFileRejected,
  removeOutdatedFitFile
} from '../server/utils/fit-file-versions'
import { linkWorkoutToMatchingPlannedWorkout } from '../server/utils/planned-workout-linking'
import { findWorkoutOfRepeatedFitFile, isSameRecording } from '../server/utils/repeated-fit-file'
import { waitForSharedLock } from '../server/utils/shared-lock'
import type { PowerReadings } from '../server/utils/power-metrics'
import { calculateWorkoutStress } from '../server/utils/calculate-workout-stress'
import {
  deduplicateAfterSync,
  triggerWorkoutDeduplicationIfEnabled
} from '../server/utils/trigger-workout-deduplication'
import { createUserNotification } from '../server/utils/notifications'
import { withFuelingRefresh } from '../server/utils/nutrition/refresh-stored-fueling'
import {
  calculateLapSplits,
  calculatePaceVariability,
  calculateAveragePace,
  analyzePacingStrategy,
  detectSurges
} from '../server/utils/pacing'

/** When the clock of the extracted streams starts: at the first record that has a time. */
function getRecordsStart(records: any[] | undefined): string | null {
  const first = records?.find((record) => record.timestamp)?.timestamp
  return first ? new Date(first).toISOString() : null
}

/** The start of the stored streams. Those from before it was kept have only their file to tell. */
async function getStoredRecordsStart(fitFileId: string | null, extrasMeta: unknown) {
  const known = (extrasMeta as { recordsStart?: string } | null)?.recordsStart
  if (known) return known
  if (!fitFileId) return null
  const file = await prisma.fitFile.findUnique({
    where: { id: fitFileId },
    select: { fileData: true }
  })
  if (!file) return null
  try {
    return getRecordsStart((await parseFitFile(Buffer.from(file.fileData))).records)
  } catch (error) {
    logger.warn('The stored FIT file could not be read', { error, fitFileId })
    return null
  }
}

/** The gaps of the power meter on a clock that starts earlier. */
function shiftPowerGaps(readings: PowerReadings | null, sec: number): PowerReadings | null {
  if (!readings?.gaps || sec === 0) return readings
  return { ...readings, gaps: readings.gaps.map(([from, to]) => [from + sec, to + sec]) }
}

/** Longer than an import saves its data; the run is tried again after that. */
const IMPORT_LOCK_WAIT_MS = 120_000

/**
 * Result for a file that holds no usable activity. Parsing the same bytes again cannot
 * succeed, so this resolves instead of throwing: a throw would be retried and reported.
 */
async function rejectFitFile(
  { userId, source, rawJson }: { userId: string; source?: string; rawJson?: any },
  fitFile: { id: string; filename: string; createdAt: Date },
  reason: string
) {
  logger.warn('Rejected unreadable FIT file', { fitFileId: fitFile.id, reason })
  await markFitFileRejected(fitFile.id, fitFile.createdAt)

  const message = `"${fitFile.filename}" could not be imported because it contains no readable activity data.`

  // Wahoo sends the same file again on every sync, so only uploads notify. Its workout still has
  // the summary that came with the file.
  if (source === 'wahoo') {
    if (rawJson) {
      const { record } = await saveWahooSummary(userId, rawJson)
      await deduplicateAfterSync(userId)
      return { success: true, workoutId: record.id, filename: fitFile.filename }
    }
  } else {
    try {
      await createUserNotification(userId, {
        title: 'Workout file not imported',
        message,
        icon: 'i-lucide-triangle-alert',
        link: '/workouts/upload'
      })
    } catch (error) {
      logger.error('Failed to notify about a rejected FIT file', { error, fitFileId: fitFile.id })
    }
  }

  return { success: false, message, filename: fitFile.filename }
}

/** A newer file replaced it, or the workout was deleted. Trying again would not bring it back. */
function missingFitFile(fitFileId: string) {
  logger.warn('The FIT file is gone', { fitFileId })
  return { success: false, message: 'The file no longer exists.' }
}

export async function runIngestFitFile(payload: {
  userId: string
  fitFileId: string
  activityName?: string
  rawJson?: any
  oauthAppId?: string
  externalId?: string
  source?: string
  /** The athlete uploaded a processed file again: bring back the sessions they had deleted. */
  restoreDeleted?: boolean
}) {
  const {
    userId,
    fitFileId,
    activityName,
    rawJson,
    oauthAppId,
    externalId: providedExternalId,
    source,
    restoreDeleted
  } = payload
  // The health apps send a workout again when it changes, and until it is processed. Such a file
  // completes the stored workout instead of overwriting it, and can't go without its load.
  const isHealthFile = Boolean(providedExternalId?.startsWith('health_'))

  logger.log('Starting FIT file ingestion', {
    userId,
    fitFileId,
    hasActivityName: Boolean(activityName),
    oauthAppId,
    providedExternalId
  })

  // Retrieve the file from DB
  let fitFile = await prisma.fitFile.findUnique({
    where: { id: fitFileId }
  })

  if (!fitFile) return missingFitFile(fitFileId)

  const fitFileMeta = {
    id: fitFile.id,
    filename: fitFile.filename,
    createdAt: fitFile.createdAt
  }

  // A file is linked once everything of it is saved, so a repeated request has nothing to add. It
  // must not bring back a session that the athlete deleted meanwhile.
  const isDone = (file: { workoutId: string | null }) =>
    Boolean(file.workoutId) && source !== 'wahoo' && !restoreDeleted
  if (isDone(fitFile)) {
    return { success: true, workoutId: fitFile.workoutId, filename: fitFileMeta.filename }
  }

  const linkedWorkoutId = fitFile.workoutId

  let releaseLock: Awaited<ReturnType<typeof waitForSharedLock>> = null
  try {
    // Parse file content, then drop the local reference to `fitFile` so V8 can GC the raw
    // binary `fileData` buffer before stream extraction and DB writes.
    logger.log(`Parsing FIT file ${fitFileMeta.id}`)
    let fitData: FitData
    try {
      const buffer = Buffer.from(fitFile.fileData)
      fitFile = null
      fitData = withSessionStarts(await parseFitFile(buffer))
    } catch (error) {
      return await rejectFitFile(
        payload,
        fitFileMeta,
        error instanceof Error ? error.message : String(error)
      )
    }

    let parts = splitFitSessions(fitData)
    if (!fitData.sessions?.length && fitData.records?.length > 0) {
      logger.log('No session data found in FIT file, attempting to reconstruct from records')
      const session = reconstructSessionFromRecords(fitData.records, fitData.events)
      if (session) parts = [{ session, fitData }]
    }

    if (parts.length === 0 || parts.some(({ session }) => !session.start_time)) {
      return await rejectFitFile(
        payload,
        fitFileMeta,
        'No session data found in FIT file, or nothing tells when a session started'
      )
    }

    const restored =
      restoreDeleted && linkedWorkoutId
        ? await prisma.workout.findUnique({
            where: { id: linkedWorkoutId },
            select: { externalId: true }
          })
        : null
    const unchanged = {
      success: true,
      workoutId: linkedWorkoutId,
      filename: fitFileMeta.filename,
      unchanged: true
    }
    if (restoreDeleted && (!restored || parts.length < 2)) return unchanged

    // Multisession files keep the id that the whole file had, even if it starts with a transition.
    let baseExternalId =
      restored?.externalId ||
      providedExternalId ||
      (fitData.sessions?.length > 1
        ? normalizeFitSession(fitData.sessions[0], userId, fitFileMeta.filename).externalId
        : undefined)

    // One import of a workout at a time. Everything that depends on what is stored is decided inside
    // the lock: an upload can't know which other files are still waiting.
    const firstSession = normalizeFitSession(parts[0]!.session, userId, fitFileMeta.filename)
    const identity = {
      source: source === 'wahoo' ? source : firstSession.source,
      externalId: baseExternalId || firstSession.externalId
    }
    // Without an id from the sender, ours contains the filename. The same recording can arrive
    // under several names at once, so those wait for each other by their start.
    const isUnidentified =
      !providedExternalId &&
      source !== 'wahoo' &&
      parts.every(({ session }) => Boolean(session?.start_time))
    releaseLock = await waitForSharedLock(
      isUnidentified
        ? `fit-import:${userId}:start:${firstSession.date.getTime()}`
        : `fit-import:${userId}:${identity.source}:${identity.externalId}`,
      {
        waitMs: IMPORT_LOCK_WAIT_MS,
        localFallback: true,
        busyError: () => new Error('Another file of this workout is still being imported.')
      }
    )
    const current = await prisma.fitFile.findUnique({
      where: { id: fitFileId },
      select: { id: true, workoutId: true, createdAt: true }
    })
    if (!current) return missingFitFile(fitFileId)
    if (isDone(current)) {
      return { success: true, workoutId: current.workoutId, filename: fitFileMeta.filename }
    }
    let known = await workoutRepository.getByExternalId(
      userId,
      identity.source,
      identity.externalId
    )
    if (isUnidentified && !current.workoutId) {
      const ownExternalId = identity.externalId
      const { session, fitData: firstData } = parts[0]!
      const recording = {
        session: { ...session, total_timer_time: fitSessionDuration(session, firstData) },
        records: firstData.records
      }
      for (let copy = 2; known && !(await isSameRecording(known, recording)); copy++) {
        logger.log('Another recording has the id of this file', { fitFileId, workoutId: known.id })
        identity.externalId = baseExternalId = `${ownExternalId}_recording_${copy}`
        known = await workoutRepository.getByExternalId(
          userId,
          identity.source,
          identity.externalId
        )
      }
    }
    if (!known && isUnidentified) {
      const storedId = await findWorkoutOfRepeatedFitFile(
        userId,
        parts.map((part) => ({
          // A rebuilt session states nothing itself, and its values are worked out in another way than
          // in older imports.
          summary: {
            ...(!part.session.reconstructed &&
              normalizeFitSession(part.session, userId, fitFileMeta.filename)),
            // Without records only the summary tells recordings apart.
            ...(!part.fitData.records?.length && {
              durationSec: Math.round(fitSessionDuration(part.session, part.fitData) ?? 0)
            }),
            date: new Date(part.session.start_time)
          },
          records: part.fitData.records,
          newChannels: part.fitData.hasDeveloperPower ? ['watts'] : []
        }))
      )
      if (storedId) {
        logger.log('The recording of this file is stored already', { fitFileId, storedId })
        await removeOutdatedFitFile(fitFileId, current.createdAt)
        return { success: true, workoutId: storedId, filename: fitFileMeta.filename }
      }
    }
    const turn = known ? await beginFitFileReplacement(known.id, current) : { replacedId: null }
    if (known && !turn) {
      logger.log('A newer file of this workout is stored already', { fitFileId })
      await removeOutdatedFitFile(fitFileId, current.createdAt)
      return { success: true, workoutId: known.id, filename: fitFileMeta.filename }
    }
    const replacedFileId = turn?.replacedId ?? null

    // Last session first, so that the file is linked only after the later sessions are stored.
    let firstWorkoutId = restored ? linkedWorkoutId! : ''
    let restoredCount = 0
    // Once all sessions were stored, one that is missing was deleted by the athlete.
    const wasStored = Boolean(current.workoutId || replacedFileId)
    for (const [index, part] of [...parts.entries()].reverse()) {
      // Extract streams
      logger.log('Extracting and saving streams...')
      let streams = extractFitStreams(part.fitData.records)
      let recordsStart = getRecordsStart(part.fitData.records)
      const fileMeta = extractFitExtrasMeta(part.fitData)
      const session = completeFitSession(
        part.session,
        part.fitData,
        streams,
        fileMeta.powerReadings
      )

      // Normalize to workout
      logger.log('Normalizing session data...')
      const workoutData: ReturnType<typeof normalizeFitSession> & { oauthAppId?: string } =
        normalizeFitSession(session, userId, fitFileMeta.filename, activityName)
      if (baseExternalId) {
        workoutData.externalId =
          index === 0 ? baseExternalId : `${baseExternalId}_session_${index + 1}`
      }
      if (oauthAppId) {
        workoutData.oauthAppId = oauthAppId
      }
      if (source === 'wahoo') {
        workoutData.source = source
        const wahooType = normalizeWahooSport(rawJson?.workout_type_id)
        // Wahoo names the sport more precisely, but only for the workout as a whole.
        if (parts.length === 1 && wahooType !== 'Other') workoutData.type = wahooType
        await restoreWahooIdentity(userId, workoutData.externalId)
      }

      const stored = await workoutRepository.getByExternalId(
        userId,
        workoutData.source,
        workoutData.externalId
      )
      if (stored ? restored : index > 0 && source === 'wahoo' && wasStored) continue
      restoredCount++

      // A Wahoo file adds to the summary of its workout, any other one replaces the recording.
      const storedWorkout = source === 'wahoo' ? null : stored
      const storedStreams = storedWorkout
        ? await workoutStreamRepository.findByWorkoutIdOrThrow(storedWorkout.id)
        : null
      const workoutUpdate = !storedWorkout
        ? workoutData
        : isHealthFile
          ? mergeRefreshedSummary(workoutData, streams, storedStreams)
          : clearReplacedSummary(workoutData, streams, storedStreams)
      let powerReadings = isHealthFile
        ? powerReadingsAfterRefresh(streams, storedStreams, fileMeta)
        : fileMeta.powerReadings
      let pauses = findPauses(part.fitData, part.session.total_timer_time)
      if (isHealthFile && storedStreams) {
        const storedStart = await getStoredRecordsStart(replacedFileId, storedStreams.extrasMeta)
        recordsStart ??= storedStart
        const start = recordsStart ? Date.parse(recordsStart) : 0
        const storedOffsetSec = storedStart
          ? Math.round((Date.parse(storedStart) - start) / 1000)
          : 0
        const merged = mergeRefreshedStreams(streams, storedStreams, storedOffsetSec)
        const shiftSec = merged.startShiftSec
        powerReadings = shiftPowerGaps(
          powerReadings as PowerReadings | null,
          powerReadings === fileMeta.powerReadings ? shiftSec : shiftSec + storedOffsetSec
        )
        pauses = pauses.map(({ from, to }) => ({ from: from + shiftSec, to: to + shiftSec }))
        streams = merged.streams
        if (recordsStart) {
          recordsStart = new Date(start - merged.startShiftSec * 1000).toISOString()
        }
      }
      const extrasMeta = { ...fileMeta, powerReadings, recordsStart }

      // Calculate derived metrics from streams if not present in session
      // For Zwift workouts, TSS and normalized power might be missing
      if (!workoutData.normalizedPower && streams.watts && streams.watts.length > 0) {
        // Simple calculation of NP (would require more complex logic for proper NP)
        // For now, let's rely on calculateWorkoutStress to do the heavy lifting later
        logger.log('Normalized power missing from session, will be calculated from streams')
      }

      // Calculate pacing metrics
      let lapSplits = null
      let paceVariability = null
      let avgPacePerKm = null
      let pacingStrategy = null
      let surges = null

      const timeData = streams.time || []
      const distanceData = streams.distance || []
      const velocityData = streams.velocity || []

      // The streams keep the elapsed time, but standing still with the timer stopped is no pace.
      const activeTime = toActiveTimes(timeData, pauses)

      if (timeData.length > 0 && distanceData.length > 0) {
        // Calculate lap splits (1km intervals)
        lapSplits = calculateLapSplits(timeData, distanceData, 1000, activeTime)
        logger.log('Calculated lap splits', { laps: lapSplits.length })

        // Calculate pace variability
        if (velocityData.length > 0) {
          paceVariability = calculatePaceVariability(velocityData)
          logger.log('Calculated pace variability', { variability: paceVariability })

          // Calculate average pace
          avgPacePerKm = calculateAveragePace(
            activeTime[activeTime.length - 1]!,
            distanceData[distanceData.length - 1]!
          )
          logger.log('Calculated average pace', { avgPacePerKm })
        }

        // Analyze pacing strategy
        if (lapSplits && lapSplits.length >= 2) {
          pacingStrategy = analyzePacingStrategy(lapSplits)
          logger.log('Analyzed pacing strategy', { strategy: pacingStrategy.strategy })
        }

        // Detect surges
        if (velocityData.length > 20 && timeData.length > 20) {
          surges = detectSurges(velocityData, timeData)
          logger.log('Detected surges', { count: surges.length })
        }
      }

      // Upsert workout
      // The load of a refreshed workout is worked out again from the new data.
      const load = storedWorkout
        ? {
            tss: workoutData.tss ?? null,
            tssEstimate: null,
            trainingLoad: null,
            hrLoad: null,
            intensity: null,
            ...(!isHealthFile && { kilojoules: workoutData.kilojoules ?? null })
          }
        : {}
      // A Wahoo file adds to the summary. A session of a multisport file replaces the whole.
      const updateData =
        source === 'wahoo' && parts.length === 1
          ? omitUnstatedSessionTotals(
              keepStatedValues(
                workoutUpdate,
                normalizeFitSession(part.session, userId, fitFileMeta.filename),
                stored
              ),
              part.session
            )
          : workoutUpdate
      const { record: upsertedWorkout } = await workoutRepository.upsert(
        userId,
        workoutData.source,
        workoutData.externalId,
        { ...workoutData, rawJson: rawJson || null },
        {
          ...updateData,
          ...load,
          ...(source === 'wahoo' &&
            parts.length > 1 &&
            index === 0 && {
              distanceMeters: workoutData.distanceMeters ?? null,
              averageWatts: workoutData.averageWatts ?? null,
              normalizedPower: workoutData.normalizedPower ?? null,
              averageHr: workoutData.averageHr ?? null,
              averageCadence: workoutData.averageCadence ?? null,
              averageSpeed: workoutData.averageSpeed ?? null,
              tss: workoutData.tss ?? null,
              elapsedTimeSec: null,
              kilojoules: null,
              weightedAvgWatts: null,
              tssEstimate: null,
              intensity: null,
              hrLoad: null
            }),
          rawJson: rawJson || null
        }
      )

      logger.log(`Upserted workout: ${upsertedWorkout.id}`)

      // Save streams
      await workoutStreamRepository.upsert(upsertedWorkout.id, {
        ...streams,
        extrasMeta,
        lapSplits,
        paceVariability,
        avgPacePerKm,
        pacingStrategy,
        surges,
        ...(await importedZoneTimes(userId, upsertedWorkout.type, { ...streams, extrasMeta }))
      })

      // Calculate stress metrics
      try {
        await calculateWorkoutStress(upsertedWorkout.id, userId, {
          requireLoad: isHealthFile || Boolean(storedWorkout)
        })
        logger.log(`Calculated workout stress for ${upsertedWorkout.id}`)
      } catch (error) {
        if (isHealthFile || storedWorkout) throw error
        logger.error(`Failed to calculate workout stress for ${upsertedWorkout.id}:`, { error })
      }

      if (storedWorkout) await workoutRepository.markAnalysisOutdated(upsertedWorkout.id)

      try {
        await linkWorkoutToMatchingPlannedWorkout(upsertedWorkout)
      } catch (error) {
        logger.error('Failed to link the imported workout to its plan', {
          workoutId: upsertedWorkout.id,
          error
        })
      }

      // The file can link to one workout only: the first session's. The link also tells that the
      // file is processed, so it comes last.
      if (index === 0) {
        await finishFitFileReplacement(upsertedWorkout.id, fitFileId, replacedFileId)
      }

      firstWorkoutId = upsertedWorkout.id
    }

    if (restored && restoredCount === 0) return unchanged

    try {
      await triggerWorkoutDeduplicationIfEnabled(userId)
    } catch (error) {
      logger.error('Failed to trigger workout deduplication', { error, userId })
    }

    return {
      success: true,
      workoutId: firstWorkoutId,
      filename: fitFileMeta.filename
    }
  } catch (error) {
    logger.error('Error processing FIT file', { error, fitFileId })
    throw error
  } finally {
    await releaseLock?.()
  }
}

const runAndRefreshFueling = withFuelingRefresh('IngestFitFile', runIngestFitFile)

export const ingestFitFile = task({
  id: 'ingest-fit-file',
  queue: userIngestionQueue,
  maxDuration: 600, // 10 minutes for heavy processing
  run: runAndRefreshFueling
})

registerTaskHandler('ingest-fit-file', runAndRefreshFueling)
