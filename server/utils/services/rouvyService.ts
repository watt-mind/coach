import { discardAdherenceIfRemeasured, MEASURED_SELECT } from '../outdated-adherence'
import { EFFORT_SELECT, isEstimatedTSS, keepManualEdits } from '../workout-edits'
import crypto from 'node:crypto'
import { prisma } from '../db'
import { workoutRepository } from '../repositories/workoutRepository'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { fetchRouvyActivityFitFile } from '../rouvy'
import {
  parseFitFile,
  normalizeFitSession,
  extractFitStreams,
  reconstructSessionFromRecords,
  extractFitExtrasMeta,
  type FitData
} from '../fit'
import { omitUnstatedSessionTotals } from '../fit-session-totals'
import { calculateWorkoutStress } from '../calculate-workout-stress'
import {
  calculateLapSplits,
  calculatePaceVariability,
  calculateAveragePace,
  analyzePacingStrategy,
  detectSurges
} from '../pacing'
import { refreshFuelingAfterImport } from '../nutrition/refresh-stored-fueling'
import { registerTaskHandler } from '../task-registry'

/** Drop large FIT arrays so V8 can reclaim memory after stream upsert. */
function releaseFitData(fitData: FitData | null | undefined) {
  if (!fitData) return
  for (const key of ['records', 'sessions', 'laps', 'events', 'device_infos'] as const) {
    const value = fitData[key]
    if (Array.isArray(value)) value.length = 0
  }
}

export interface IngestRouvyFitPayload {
  userId: string
  workoutId: string
  activityId: string
}

export async function ingestRouvyFitFile(payload: IngestRouvyFitPayload) {
  return refreshFuelingAfterImport(payload.userId, 'IngestRouvyFit', () =>
    enrichFromRouvyFitFile(payload)
  )
}

async function enrichFromRouvyFitFile(payload: IngestRouvyFitPayload) {
  const { userId, workoutId, activityId } = payload

  console.log('[RouvyService] Starting ROUVY FIT file ingestion', { userId, workoutId, activityId })

  const integration = await prisma.integration.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'rouvy'
      }
    }
  })

  if (!integration) {
    throw new Error('ROUVY integration not found for user')
  }

  let fitData: FitData | undefined
  try {
    console.log(`[RouvyService] Fetching FIT file for ROUVY activity ${activityId}...`)
    const fitBuffer = await fetchRouvyActivityFitFile(integration, activityId)

    // Parse file content
    console.log('[RouvyService] Parsing FIT file from ROUVY...')
    fitData = await parseFitFile(fitBuffer)

    // Get main session
    let session = fitData.sessions[0]
    if (!session) {
      if (fitData.records && fitData.records.length > 0) {
        console.log(
          '[RouvyService] No session data found in FIT file, attempting to reconstruct from records'
        )
        session = reconstructSessionFromRecords(fitData.records)
      }
    }

    if (!session) {
      throw new Error('No session data found in FIT file and could not reconstruct from records')
    }

    // Normalize to workout
    console.log('[RouvyService] Normalizing session data...')
    const workoutData = normalizeFitSession(session, userId, `rouvy_${activityId}.fit`)

    // Extract streams
    console.log('[RouvyService] Extracting and saving streams...')
    const streams = extractFitStreams(fitData.records)
    const extrasMeta = extractFitExtrasMeta(fitData)

    // Calculate pacing metrics
    let lapSplits: any = null
    let paceVariability: number | null = null
    let avgPacePerKm: number | null = null
    let pacingStrategy: any = null
    let surges: any = null

    const timeData = streams.time || []
    const distanceData = streams.distance || []
    const velocityData = streams.velocity || []

    if (timeData.length > 0 && distanceData.length > 0) {
      lapSplits = calculateLapSplits(timeData, distanceData, 1000)
      if (velocityData.length > 0) {
        paceVariability = calculatePaceVariability(velocityData)
        const lastTime = timeData[timeData.length - 1]
        const lastDist = distanceData[distanceData.length - 1]
        if (typeof lastTime === 'number' && typeof lastDist === 'number') {
          avgPacePerKm = calculateAveragePace(lastTime, lastDist)
        }
      }
      if (lapSplits && lapSplits.length >= 2) {
        pacingStrategy = analyzePacingStrategy(lapSplits)
      }
      if (velocityData.length > 20 && timeData.length > 20) {
        surges = detectSurges(velocityData, timeData)
      }
    }

    // Update workout with detailed data from FIT
    // The provider identity set by the activity sync must survive: resync looks it up.
    // So must the title and sport of ROUVY, because the file only has generic ones.
    const {
      externalId: _externalId,
      source: _source,
      title: _title,
      type: _type,
      ...details
    } = workoutData
    const fitDetails: Partial<typeof details> = details
    // Without them in the file, these are the time of the import and zero.
    if (!session.start_time) delete fitDetails.date
    if (!fitDetails.durationSec) delete fitDetails.durationSec
    const stored = await prisma.workout.findUnique({
      where: { id: workoutId },
      select: {
        manuallyEditedFields: true,
        averageHr: true,
        tss: true,
        tssEstimate: true,
        trainingLoad: true,
        ...MEASURED_SELECT,
        ...EFFORT_SELECT
      }
    })
    if (
      stored &&
      ((stored.trainingLoad ?? 0) > 0 || ((stored.tss ?? 0) > 0 && !isEstimatedTSS(stored)))
    ) {
      Reflect.deleteProperty(fitDetails, 'tss')
    }
    const updated = await workoutRepository.update(
      workoutId,
      keepManualEdits(omitUnstatedSessionTotals(fitDetails, session), stored)
    )
    await discardAdherenceIfRemeasured(stored, updated)
    await workoutRepository.markAnalysisOutdatedIfRemeasured(stored, updated)

    // Save streams
    await workoutStreamRepository.upsert(workoutId, {
      ...streams,
      extrasMeta,
      lapSplits,
      paceVariability,
      avgPacePerKm,
      pacingStrategy,
      surges
    })

    // Persist FIT bytes without copying into a second Uint8Array
    const hash = crypto.createHash('sha256').update(fitBuffer).digest('hex')

    await prisma.fitFile.upsert({
      where: { workoutId },
      create: {
        userId,
        workoutId,
        filename: `rouvy_${activityId}.fit`,
        fileData: fitBuffer as any,
        hash
      },
      update: {
        fileData: fitBuffer as any,
        hash
      }
    })

    // Recalculate stress metrics with high-res data
    try {
      await calculateWorkoutStress(workoutId, userId)
    } catch (error) {
      console.error(`[RouvyService] Failed to calculate workout stress for ${workoutId}:`, {
        error
      })
    }

    return {
      success: true,
      workoutId
    }
  } catch (error) {
    console.error('[RouvyService] Error processing ROUVY FIT file', { error, activityId })
    throw error
  } finally {
    releaseFitData(fitData)
  }
}

export const rouvyService = {
  ingestRouvyFitFile
}

// Register task handler for Redis/BullMQ worker execution
registerTaskHandler('ingest-rouvy-fit', ingestRouvyFitFile)
