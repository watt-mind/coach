import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { fetchWahooWorkouts, normalizeWahooWorkout } from '../server/utils/wahoo'
import { areConsecutiveSports } from '../server/utils/services/deduplicationService'
import {
  findWorkoutOverlaps,
  overlapWindow
} from '../server/utils/repositories/workoutOverlapRepository'
import { prisma } from '../server/utils/db'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestActivities } from '../server/utils/integration-settings'
import { saveWahooSummary } from '../server/utils/wahoo-summary'
import { withSyncFollowUps } from '../server/utils/sync-follow-ups'
import type { IngestionResult } from './types'
import crypto from 'crypto'
import { dispatchTask } from '../server/utils/task-dispatcher'

// Wahoo Cloud API caps `per_page` well below this, but 100 is a safe, generous page size.
const WAHOO_PAGE_SIZE = 100
// Safety cap on the number of pages we'll fetch in one sync, in case the API misbehaves
// (e.g. `total` never converges or pages keep returning full batches indefinitely).
const WAHOO_MAX_PAGES = 50
// Small delay between page requests to stay comfortably under Wahoo's rate limits.
const WAHOO_PAGE_DELAY_MS = 250

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

type WahooWorkout = Awaited<ReturnType<typeof fetchWahooWorkouts>>['workouts'][number]

// Wahoo documents descending starts at https://cloud-api.wahooligan.com/#get-all-workouts.
// Process the entire boundary page, including older activities uploaded during the window.
export async function fetchAllWahooWorkouts(
  integration: Parameters<typeof fetchWahooWorkouts>[0],
  start?: Date,
  end?: Date
): Promise<WahooWorkout[]> {
  const allWorkouts: WahooWorkout[] = []
  let page = 1
  let fetched = 0
  let previous = Infinity
  let descending = true
  while (page <= WAHOO_MAX_PAGES) {
    let { workouts, total } = await fetchWahooWorkouts(integration, page, WAHOO_PAGE_SIZE)
    for (let retry = 0; !workouts.length && fetched < total && retry < 2; retry++) {
      await sleep(WAHOO_PAGE_DELAY_MS)
      ;({ workouts, total } = await fetchWahooWorkouts(integration, page, WAHOO_PAGE_SIZE))
    }
    fetched += workouts.length
    logger.log(
      `Fetched Wahoo page ${page}: ${workouts.length} workouts (${fetched}/${total} total)`
    )
    for (const workout of workouts) {
      const time = Date.parse(workout.starts)
      if (!Number.isFinite(time) || time > previous) descending = false
      previous = time
      if (end && time > end.getTime()) continue
      if (start && time < start.getTime()) {
        const uploaded = Date.parse(workout.created_at)
        if (
          !Number.isFinite(uploaded) ||
          uploaded < start.getTime() ||
          (end && uploaded > end.getTime())
        )
          continue
      }
      allWorkouts.push(workout)
    }
    if (!workouts.length && fetched < total) {
      // The total can count workouts that the list leaves out, so what there is gets imported.
      logger.warn(`Wahoo returned only ${fetched} of ${total} workouts`)
    }
    if (!workouts.length || fetched >= total || (start && descending && previous < start.getTime()))
      break
    page++
    if (page <= WAHOO_MAX_PAGES) await sleep(WAHOO_PAGE_DELAY_MS)
  }

  if (page > WAHOO_MAX_PAGES) {
    logger.warn(
      `Wahoo pagination hit the safety cap of ${WAHOO_MAX_PAGES} pages; some workouts may not have been fetched`,
      { fetched }
    )
  }

  return allWorkouts
}

type Payload = {
  userId: string
  startDate: string
  endDate?: string
}

export const ingestWahooTask = task({
  id: 'ingest-wahoo',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: withSyncFollowUps('IngestWahoo', async (payload: Payload): Promise<IngestionResult> => {
    const { userId, startDate, endDate = new Date().toISOString() } = payload

    logger.log('Starting Wahoo ingestion', { userId, startDate, endDate })

    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'wahoo'
        }
      }
    })

    if (!integration) {
      logger.log('Wahoo integration not found for user; skipping ingestion', { userId })
      return integrationDisconnectedResult('Wahoo', { userId, startDate, endDate })
    }

    const settings = integration.settings as Record<string, any> | null
    if (!shouldIngestActivities('wahoo', integration.ingestWorkouts, settings)) {
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })
      return { success: true, counts: { workouts: 0 }, userId, startDate, endDate }
    }

    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('Wahoo', { userId, startDate, endDate })
    }

    try {
      logger.log('Fetching workouts from Wahoo...')
      const workouts = await fetchAllWahooWorkouts(
        integration,
        new Date(startDate),
        new Date(endDate)
      )

      const connection = await prisma.integration.findUnique({
        where: { id: integration.id },
        select: { id: true }
      })
      if (!connection) return integrationDisconnectedResult('Wahoo', { userId, startDate, endDate })

      let workoutsUpserted = 0
      let workoutsSkipped = 0
      let fitFilesTriggered = 0

      for (const workout of workouts) {
        const window = overlapWindow(new Date(workout.starts), Math.round(workout.minutes * 60), 60)
        const overlaps = await findWorkoutOverlaps(userId, 'intervals', window)
        const existingFromIntervals = overlaps.find(
          (existing) => !areConsecutiveSports(existing, normalizeWahooWorkout(workout, userId))
        )

        if (existingFromIntervals) {
          logger.log(
            `Skipping Wahoo workout ${workout.id} - already exists from Intervals.icu (workout ${existingFromIntervals.id})`
          )
          workoutsSkipped++
          continue
        }

        // The FIT file adds the details later; until then, or without it, the summary stands.
        const { isNew, externalId } = await saveWahooSummary(userId, workout)
        if (isNew) {
          workoutsUpserted++
        }

        // Check if we should process the FIT file
        if (workout.workout_summary?.file?.url) {
          logger.log(`Found FIT file for Wahoo workout ${workout.id}, downloading...`)

          try {
            const fileResponse = await fetch(workout.workout_summary.file.url)
            if (!fileResponse.ok) {
              throw new Error(`Failed to download FIT file: ${fileResponse.statusText}`)
            }

            const arrayBuffer = await fileResponse.arrayBuffer()
            const buffer = Buffer.from(arrayBuffer)

            // Calculate hash to avoid duplicates
            const hash = crypto.createHash('sha256').update(buffer).digest('hex')
            const filename = `wahoo_${workout.id}.fit`

            // Reuse only this user’s file; identical bytes may belong to other athletes.
            let fitFile = await prisma.fitFile.findFirst({
              where: { userId, hash }
            })

            if (fitFile) {
              fitFile = await prisma.fitFile.update({
                where: { id: fitFile.id },
                data: {
                  userId,
                  filename,
                  fileData: buffer,
                  createdAt: new Date()
                }
              })
            } else {
              fitFile = await prisma.fitFile.create({
                data: {
                  userId,
                  filename,
                  fileData: buffer,
                  hash
                }
              })
            }

            logger.log(`Saved FIT file to database, triggering ingestion task...`)

            // Trigger ingest-fit-file which will handle detailed streams and stress calculation
            await dispatchTask(
              'ingest-fit-file',
              {
                userId,
                fitFileId: fitFile.id,
                activityName: workout.workout_summary.name || workout.name || undefined,
                source: 'wahoo',
                externalId,
                rawJson: workout
              },
              {
                concurrencyKey: userId,
                tags: [`user:${userId}`]
              }
            )

            fitFilesTriggered++
          } catch (error) {
            logger.error(
              `Failed to process FIT file for workout ${workout.id}, keeping stored summary`,
              { error }
            )
          }
        }
      }

      logger.log(
        `Wahoo sync complete: ${workoutsUpserted} processed (${fitFilesTriggered} via FIT file), ${workoutsSkipped} skipped`
      )

      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })

      return {
        success: true,
        counts: {
          workouts: workoutsUpserted,
          fitFiles: fitFilesTriggered
        },
        skipped: workoutsSkipped,
        userId,
        startDate,
        endDate
      }
    } catch (error) {
      logger.error('Error ingesting Wahoo data', { error })

      const recorded = await writeSyncStatus(
        integration.id,
        {
          syncStatus: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Unknown error'
        },
        { ingestionFailed: true }
      )
      // Disconnected during the run: whatever failed, there is nothing left to retry.
      if (!recorded) {
        return integrationDisconnectedResult('Wahoo', { userId, startDate, endDate })
      }

      throw error
    }
  })
})
