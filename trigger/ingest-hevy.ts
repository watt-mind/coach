import { importedStrengthLoad } from '../shared/strength-load'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import type { Prisma } from '@prisma/client'
import { strengthImportLoads } from './utils/strength-import-loads'
import { prisma } from '../server/utils/db'
import {
  discardAdherenceIfRemeasured,
  discardAdherenceIfSetsChanged,
  hasSetAnalysis,
  readRecordedSets
} from '../server/utils/outdated-adherence'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { lockUser, USER_LOCK_TRANSACTION } from '../server/utils/user-lock'
import { lockImportedWorkout } from '../server/utils/lock-imported-workout'
import { keepManualEdits } from '../server/utils/workout-edits'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestActivities } from '../server/utils/integration-settings'
import {
  fetchHevyWorkouts,
  fetchHevyExerciseTemplate,
  normalizeHevySetType,
  normalizeHevyWorkout,
  isHevyWorkoutInDateWindow
} from '../server/utils/hevy'
import { roundToTwoDecimals } from '../server/utils/number'
import { withSyncFollowUps } from '../server/utils/sync-follow-ups'
import type { IngestionResult } from './types'

type Payload = {
  userId: string
  startDate?: string
  endDate?: string
  fullSync?: boolean
}

export const ingestHevyTask = task({
  id: 'ingest-hevy',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: withSyncFollowUps('IngestHevy', async (payload: Payload): Promise<IngestionResult> => {
    const { userId, startDate, endDate, fullSync } = payload

    // 1. Get Integration
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'hevy'
        }
      }
    })

    if (!integration) {
      logger.log('Hevy integration not found for user; skipping ingestion', { userId })
      return integrationDisconnectedResult('Hevy', { userId, startDate, endDate })
    }

    if (!integration.accessToken) {
      throw new Error('Hevy integration is missing an API key')
    }

    const settings = (integration.settings as Record<string, any> | null) || {}

    if (!shouldIngestActivities('hevy', integration.ingestWorkouts, settings)) {
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })

      return {
        success: true,
        counts: {
          workouts: 0
        },
        userId
      }
    }

    const apiKey = integration.accessToken

    // 2. Fetch Workouts (Pagination)
    let page = 1
    const pageSize = 10
    let keepFetching = true
    let totalSynced = 0
    let newWorkouts = 0

    // One template lookup per exercise and run, also when it fails
    const lookedUp = new Set<string>()

    // Update status
    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('Hevy', { userId, startDate, endDate })
    }

    const loads = strengthImportLoads(userId)
    try {
      while (keepFetching) {
        console.log(`Fetching Hevy workouts page ${page}...`)
        const response = await fetchHevyWorkouts(apiKey, page, pageSize)
        const workouts = response.workouts

        if (!Array.isArray(workouts)) {
          throw new Error(`Hevy workouts missing on page ${page}`)
        }
        if (workouts.length === 0) {
          keepFetching = false
          break
        }

        for (const hevyWorkout of workouts) {
          const { inWindow, beforeWindow } = isHevyWorkoutInDateWindow(
            hevyWorkout,
            startDate,
            endDate
          )

          if (beforeWindow) {
            keepFetching = false
            break
          }

          if (!inWindow) {
            continue
          }

          // Handle Exercises & Sets
          const exercises: Omit<Prisma.WorkoutExerciseUncheckedCreateInput, 'workoutId'>[] = []

          for (const hevyExercise of hevyWorkout.exercises) {
            // 1. Ensure Exercise Exists (Template)
            let exercise = await prisma.exercise.findUnique({
              where: { externalId: hevyExercise.exercise_template_id }
            })

            if (!exercise) {
              let templateData: Prisma.ExerciseCreateInput = {
                externalId: hevyExercise.exercise_template_id,
                title: hevyExercise.title || 'Unknown Exercise'
              }

              try {
                lookedUp.add(hevyExercise.exercise_template_id)
                const template = await fetchHevyExerciseTemplate(
                  apiKey,
                  hevyExercise.exercise_template_id
                )
                templateData = {
                  externalId: template.id || hevyExercise.exercise_template_id,
                  title: template.title || hevyExercise.title || 'Unknown Exercise',
                  type: template.type,
                  primaryMuscle: template.primary_muscle_group,
                  secondaryMuscles: template.secondary_muscle_groups
                }
              } catch {
                // Fall back to basic workout exercise fields when template lookup fails
              }

              exercise = await prisma.exercise.upsert({
                where: { externalId: templateData.externalId! },
                create: templateData,
                update: {}
              })
            } else if (
              !exercise.type &&
              !exercise.primaryMuscle &&
              !lookedUp.has(hevyExercise.exercise_template_id)
            ) {
              // Stored while the template lookup failed: try it again
              lookedUp.add(hevyExercise.exercise_template_id)
              try {
                const template = await fetchHevyExerciseTemplate(
                  apiKey,
                  hevyExercise.exercise_template_id
                )
                exercise = await prisma.exercise.update({
                  where: { id: exercise.id },
                  data: {
                    type: template.type,
                    primaryMuscle: template.primary_muscle_group,
                    ...(!exercise.secondaryMuscles?.length && {
                      secondaryMuscles: template.secondary_muscle_groups
                    })
                  }
                })
              } catch {
                // A later sync tries again
              }
            }

            // 2. Collect the exercise with its sets
            exercises.push({
              exerciseId: exercise.id,
              order: hevyExercise.index,
              notes: hevyExercise.notes,
              supersetId:
                hevyExercise.superset_id == null ? null : String(hevyExercise.superset_id),
              sets: {
                create: hevyExercise.sets.map((hevySet) => ({
                  order: hevySet.index,
                  type: normalizeHevySetType(hevySet),
                  weight: hevySet.weight_kg != null ? roundToTwoDecimals(hevySet.weight_kg) : null,
                  weightUnit: 'kg',
                  reps: hevySet.reps,
                  distanceMeters: hevySet.distance_meters,
                  durationSec: hevySet.duration_seconds,
                  rpe: hevySet.rpe
                }))
              }
            })
          }

          const normalized = normalizeHevyWorkout(hevyWorkout, userId)

          // 3. Save the workout, its exercises and what that outdates in one step, so a failure
          // can't leave half of them
          const { workout, existingWorkout, isAnalysisOutdated, releasedPlanId } =
            await prisma.$transaction(async (tx) => {
              // First, as in a merge of copies: that one locks the sets before this workout
              await lockUser(tx, userId)
              // Held until the commit, so that no correction is saved between reading and writing
              const existingWorkout = await lockImportedWorkout(tx, userId, 'hevy', hevyWorkout.id)
              // New sets can outdate only a comparison with a plan or an analysis
              const storedSets =
                existingWorkout &&
                (existingWorkout.plannedWorkoutId || hasSetAnalysis(existingWorkout))
                  ? await readRecordedSets(existingWorkout.id, tx)
                  : null
              const workout = await tx.workout.upsert({
                where: {
                  userId_source_externalId: {
                    userId,
                    source: 'hevy',
                    externalId: normalized.externalId
                  }
                },
                // Also clears `kilojoules`, which earlier syncs filled with the lifted weight.
                update: keepManualEdits(
                  {
                    ...normalized,
                    ...importedStrengthLoad(normalized.durationSec, existingWorkout)
                  },
                  existingWorkout
                ),
                create: { ...normalized, ...importedStrengthLoad(normalized.durationSec) }
              })
              await discardAdherenceIfRemeasured(existingWorkout, workout, tx)
              const isRemeasured = await workoutRepository.markAnalysisOutdatedIfRemeasured(
                existingWorkout,
                workout,
                tx
              )
              await tx.workoutExercise.deleteMany({ where: { workoutId: workout.id } })
              for (const data of exercises) {
                await tx.workoutExercise.create({ data: { ...data, workoutId: workout.id } })
              }
              const haveSetsChanged = await discardAdherenceIfSetsChanged(storedSets, workout, tx)
              const releasedPlanId = await workoutRepository.releasePlanOfMovedImport(
                existingWorkout,
                workout,
                tx
              )
              return {
                workout,
                existingWorkout,
                isAnalysisOutdated: isRemeasured || haveSetsChanged,
                releasedPlanId
              }
            }, USER_LOCK_TRANSACTION)
          if (isAnalysisOutdated) await workoutRepository.announceUpdate(workout)
          if (releasedPlanId) await workoutRepository.announceReleasedPlan(workout, releasedPlanId)
          loads.record(existingWorkout, workout)

          // An interrupted import may have committed the row before it saved the sets.
          if (
            !existingWorkout ||
            !integration.lastSyncAt ||
            existingWorkout.createdAt > integration.lastSyncAt
          )
            newWorkouts++
        }

        totalSynced += workouts.length

        if (
          workouts.length < pageSize ||
          (typeof response.page_count === 'number' &&
            response.page_count > 0 &&
            page >= response.page_count)
        ) {
          keepFetching = false
        } else {
          page++
        }
      }

      // Success
      await writeSyncStatus(integration.id, {
        syncStatus: 'SUCCESS',
        lastSyncAt: new Date(),
        errorMessage: null
      })

      return {
        success: true,
        counts: {
          workouts: newWorkouts
        },
        userId
      }
    } catch (error: any) {
      console.error('Hevy Sync Error:', error)

      const recorded = await writeSyncStatus(
        integration.id,
        {
          syncStatus: 'FAILED',
          errorMessage: error.message || 'Unknown error'
        },
        { ingestionFailed: true }
      )
      // Disconnected during the run: whatever failed, there is nothing left to retry.
      if (!recorded) {
        return integrationDisconnectedResult('Hevy', { userId, startDate, endDate })
      }

      throw error
    } finally {
      await loads.refresh()
    }
  })
})
