import './init'
import { Prisma } from '@prisma/client'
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
  splitFitSessions
} from '../server/utils/fit'
import { mergeRefreshedStreams, mergeRefreshedSummary } from '../server/utils/workout-refresh'
import { normalizeWahooSport } from '../server/utils/activity-mapping'
import { restoreWahooIdentity } from '../server/utils/wahoo-identity'
import { waitForSharedLock } from '../server/utils/shared-lock'
import { calculateWorkoutStress } from '../server/utils/calculate-workout-stress'
import { triggerWorkoutDeduplicationIfEnabled } from '../server/utils/trigger-workout-deduplication'
import { createUserNotification } from '../server/utils/notifications'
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
async function getStoredRecordsStart(workoutId: string, extrasMeta: unknown) {
  const known = (extrasMeta as { recordsStart?: string } | null)?.recordsStart
  if (known) return known
  const file = await prisma.fitFile.findUnique({ where: { workoutId }, select: { fileData: true } })
  if (!file) return null
  try {
    return getRecordsStart((await parseFitFile(Buffer.from(file.fileData))).records)
  } catch (error) {
    logger.warn('The stored FIT file could not be read', { error, workoutId })
    return null
  }
}

/** Longer than an import saves its data; the run is tried again after that. */
const IMPORT_LOCK_WAIT_MS = 120_000

/**
 * The stored workout when a file that arrived after this one is linked to it. Imports run side by
 * side, so the older file can be the last to get here.
 */
async function getWorkoutOfNewerFile(
  userId: string,
  workout: { source: string; externalId: string },
  fitFile: { id: string; createdAt: Date }
) {
  const stored = await workoutRepository.getByExternalId(userId, workout.source, workout.externalId)
  if (!stored) return null
  const linked = await prisma.fitFile.findUnique({
    where: { workoutId: stored.id },
    select: { id: true, createdAt: true }
  })
  return linked && linked.id !== fitFile.id && linked.createdAt > fitFile.createdAt ? stored : null
}

/**
 * Result for a file that holds no usable activity. Parsing the same bytes again cannot
 * succeed, so this resolves instead of throwing: a throw would be retried and reported.
 */
async function rejectFitFile(
  { userId, source }: { userId: string; source?: string },
  fitFile: { id: string; filename: string },
  reason: string
) {
  logger.warn('Rejected unreadable FIT file', { fitFileId: fitFile.id, reason })

  const message = `"${fitFile.filename}" could not be imported because it contains no readable activity data.`

  // Wahoo sends the same file again on every sync, so only uploads notify.
  if (source !== 'wahoo') {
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
  /** The file replaces the one of the stored workout. */
  refresh?: boolean
}) {
  const {
    userId,
    fitFileId,
    activityName,
    rawJson,
    oauthAppId,
    externalId: providedExternalId,
    refresh,
    source
  } = payload

  logger.log('Starting FIT file ingestion', {
    userId,
    fitFileId,
    hasActivityName: Boolean(activityName),
    oauthAppId,
    providedExternalId
  })

  // Retrieve the file from DB
  const fitFile = await prisma.fitFile.findUnique({
    where: { id: fitFileId }
  })

  if (!fitFile) return missingFitFile(fitFileId)

  // A file is linked once everything of it is saved, so a repeated request has nothing to add.
  if (refresh && fitFile.workoutId) {
    return { success: true, workoutId: fitFile.workoutId, filename: fitFile.filename }
  }

  let releaseLock: Awaited<ReturnType<typeof waitForSharedLock>> = null
  try {
    // Parse file content
    logger.log(`Parsing FIT file ${fitFile.id}`)
    let fitData: FitData
    try {
      fitData = await parseFitFile(Buffer.from(fitFile.fileData))
    } catch (error) {
      return await rejectFitFile(
        payload,
        fitFile,
        error instanceof Error ? error.message : String(error)
      )
    }

    let parts = splitFitSessions(fitData)
    if (parts.length === 0) {
      if (fitData.records && fitData.records.length > 0) {
        logger.log('No session data found in FIT file, attempting to reconstruct from records')
        parts = [{ session: reconstructSessionFromRecords(fitData.records), fitData }]
      }
    }

    if (parts.length === 0) {
      return await rejectFitFile(
        payload,
        fitFile,
        'No session data found in FIT file and could not reconstruct from records'
      )
    }

    // Multisession files keep the id that the whole file had, even if it starts with a transition.
    const baseExternalId =
      providedExternalId ||
      (fitData.sessions?.length > 1
        ? normalizeFitSession(fitData.sessions[0], userId, fitFile.filename).externalId
        : undefined)

    // The health apps upload a file again until it is processed, so it can't miss its load.
    const requireLoad = refresh || Boolean(providedExternalId?.startsWith('health_'))

    // One import of a workout at a time: a file merges with what the previous one stored, and the
    // check for a newer file holds until this one is linked.
    const firstSession = normalizeFitSession(parts[0]!.session, userId, fitFile.filename)
    const identity = {
      source: source === 'wahoo' ? source : firstSession.source,
      externalId: baseExternalId || firstSession.externalId
    }
    releaseLock = await waitForSharedLock(
      `fit-import:${userId}:${identity.source}:${identity.externalId}`,
      {
        waitMs: IMPORT_LOCK_WAIT_MS,
        busyError: () => new Error('Another file of this workout is still being imported.')
      }
    )
    const current = await prisma.fitFile.findUnique({
      where: { id: fitFileId },
      select: { id: true, workoutId: true, createdAt: true }
    })
    if (!current) return missingFitFile(fitFileId)
    if (refresh && current.workoutId) {
      return { success: true, workoutId: current.workoutId, filename: fitFile.filename }
    }
    const newerWorkout = await getWorkoutOfNewerFile(userId, identity, current)
    if (newerWorkout) {
      logger.log('A newer file of this workout is stored already', { fitFileId })
      if (!current.workoutId) await prisma.fitFile.delete({ where: { id: fitFileId } })
      return { success: true, workoutId: newerWorkout.id, filename: fitFile.filename }
    }

    // Last session first, so that the file is linked only after the later sessions are stored.
    let firstWorkoutId = ''
    for (const [index, part] of [...parts.entries()].reverse()) {
      // Normalize to workout
      logger.log('Normalizing session data...')
      const workoutData: ReturnType<typeof normalizeFitSession> & { oauthAppId?: string } =
        normalizeFitSession(part.session, userId, fitFile.filename, activityName)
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

      // Extract streams
      logger.log('Extracting and saving streams...')
      let streams = extractFitStreams(part.fitData.records)
      let recordsStart = getRecordsStart(part.fitData.records)

      const storedWorkout = refresh
        ? await workoutRepository.getByExternalId(
            userId,
            workoutData.source,
            workoutData.externalId
          )
        : null
      const storedStreams = storedWorkout
        ? await workoutStreamRepository.findByWorkoutIdOrThrow(storedWorkout.id)
        : null
      const workoutUpdate = refresh
        ? mergeRefreshedSummary(workoutData, streams, storedStreams)
        : workoutData
      if (storedWorkout && storedStreams) {
        const storedStart = await getStoredRecordsStart(storedWorkout.id, storedStreams.extrasMeta)
        recordsStart ??= storedStart
        const start = recordsStart ? Date.parse(recordsStart) : 0
        const merged = mergeRefreshedStreams(
          streams,
          storedStreams,
          storedStart ? Math.round((Date.parse(storedStart) - start) / 1000) : 0
        )
        streams = merged.streams
        if (recordsStart) {
          recordsStart = new Date(start - merged.startShiftSec * 1000).toISOString()
        }
      }
      const extrasMeta = { ...extractFitExtrasMeta(part.fitData), recordsStart }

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

      if (timeData.length > 0 && distanceData.length > 0) {
        // Calculate lap splits (1km intervals)
        lapSplits = calculateLapSplits(timeData, distanceData, 1000)
        logger.log('Calculated lap splits', { laps: lapSplits.length })

        // Calculate pace variability
        if (velocityData.length > 0) {
          paceVariability = calculatePaceVariability(velocityData)
          logger.log('Calculated pace variability', { variability: paceVariability })

          // Calculate average pace
          avgPacePerKm = calculateAveragePace(
            timeData[timeData.length - 1]!,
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
      const load = refresh
        ? { tss: workoutData.tss ?? null, tssEstimate: null, trainingLoad: null, hrLoad: null }
        : {}
      const { record: upsertedWorkout } = await workoutRepository.upsert(
        userId,
        workoutData.source,
        workoutData.externalId,
        { ...workoutData, rawJson: rawJson || null },
        { ...workoutUpdate, ...load, rawJson: rawJson || null }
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
        // Counted from the replaced streams. They are worked out again when they are needed.
        ...(refresh ? { hrZoneTimes: Prisma.DbNull, powerZoneTimes: Prisma.DbNull } : {})
      })

      // Calculate stress metrics
      try {
        await calculateWorkoutStress(upsertedWorkout.id, userId, { requireLoad })
        logger.log(`Calculated workout stress for ${upsertedWorkout.id}`)
      } catch (error) {
        if (requireLoad) throw error
        logger.error(`Failed to calculate workout stress for ${upsertedWorkout.id}:`, { error })
      }

      if (refresh) await workoutRepository.markAnalysisOutdated(upsertedWorkout.id)

      // The file can link to one workout only: the first session's. The link also tells that the
      // file is processed, so it comes last.
      if (index === 0) {
        // Link the canonical workout to one file. Concurrent/retried uploads may
        // create a second FitFile before either task finishes; keep the first
        // linked file and remove the now-redundant copy instead of failing the
        // ingestion on FitFile.workoutId's unique constraint.
        const linkedFitFile = await prisma.fitFile.findUnique({
          where: { workoutId: upsertedWorkout.id },
          select: { id: true }
        })
        if (linkedFitFile && linkedFitFile.id !== fitFileId && refresh) {
          await prisma.$transaction([
            prisma.fitFile.delete({ where: { id: linkedFitFile.id } }),
            prisma.fitFile.update({
              where: { id: fitFileId },
              data: { workoutId: upsertedWorkout.id }
            })
          ])
        } else if (linkedFitFile && linkedFitFile.id !== fitFileId) {
          await prisma.fitFile.delete({ where: { id: fitFileId } })
        } else {
          await prisma.fitFile.update({
            where: { id: fitFileId },
            data: { workoutId: upsertedWorkout.id }
          })
        }
      }

      firstWorkoutId = upsertedWorkout.id
    }

    try {
      await triggerWorkoutDeduplicationIfEnabled(userId)
    } catch (error) {
      logger.error('Failed to trigger workout deduplication', { error, userId })
    }

    return {
      success: true,
      workoutId: firstWorkoutId,
      filename: fitFile.filename
    }
  } catch (error) {
    logger.error('Error processing FIT file', { error, fitFileId })
    throw error
  } finally {
    await releaseLock?.()
  }
}

export const ingestFitFile = task({
  id: 'ingest-fit-file',
  queue: userIngestionQueue,
  maxDuration: 600, // 10 minutes for heavy processing
  run: runIngestFitFile
})

registerTaskHandler('ingest-fit-file', runIngestFitFile)
