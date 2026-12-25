import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { userIngestionQueue } from './queues'
import { prisma } from '../server/utils/db'
import { keepManualEdits } from '../server/utils/workout-edits'
import {
  integrationDisconnectedResult,
  writeSyncStatus
} from '../server/utils/integration-sync-status'
import { shouldIngestActivities } from '../server/utils/integration-settings'
import {
  fetchHevyWorkouts,
  fetchHevyExerciseTemplate,
  normalizeHevyWorkout,
  isHevyWorkoutInDateWindow
} from '../server/utils/hevy'
import { roundToTwoDecimals } from '../server/utils/number'
import type { IngestionResult } from './types'

export const ingestHevyTask = task({
  id: 'ingest-hevy',
  queue: userIngestionQueue,
  maxDuration: 900, // 15 minutes
  run: async (payload: {
    userId: string
    startDate?: string
    endDate?: string
    fullSync?: boolean
  }): Promise<IngestionResult> => {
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

    // Update status
    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) {
      return integrationDisconnectedResult('Hevy', { userId, startDate, endDate })
    }

    try {
      while (keepFetching) {
        console.log(`Fetching Hevy workouts page ${page}...`)
        const response = await fetchHevyWorkouts(apiKey, page, pageSize)
        const workouts = response.workouts

        if (!workouts || workouts.length === 0) {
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

          // Check if workout exists to optimize "incremental" sync
          const existingWorkout = await prisma.workout.findUnique({
            where: {
              userId_source_externalId: {
                userId,
                source: 'hevy',
                externalId: hevyWorkout.id
              }
            }
          })

          if (existingWorkout && !fullSync) {
            // If we found an existing workout and not doing full sync, we might stop
            // But Hevy sort is by date desc? Usually API default.
            // Let's assume date desc.
            // keepFetching = false
            // break
            // Actually, safe to just update.
          }

          // Normalize and Upsert Workout
          const normalized = normalizeHevyWorkout(hevyWorkout, userId)

          // Calculate total volume (tonnage)
          let totalVolume = 0
          hevyWorkout.exercises.forEach((ex) => {
            ex.sets.forEach((set) => {
              if (set.weight_kg && set.reps) {
                totalVolume += set.weight_kg * set.reps
              }
            })
          })

          // Add notes to description if present in exercises? No, keep separate.

          const workout = await prisma.workout.upsert({
            where: {
              userId_source_externalId: {
                userId,
                source: 'hevy',
                externalId: normalized.externalId
              }
            },
            update: keepManualEdits(
              {
                ...normalized,
                // Update stats that might change
                kilojoules: Math.round(totalVolume / 100) // Rough proxy or just store somewhere else?
                // Using kilojoules for Volume (load) is confusing but common hack if field missing.
                // Better to maybe put in notes or rawJson for now.
              },
              existingWorkout
            ),
            create: normalized
          })

          if (!existingWorkout) newWorkouts++

          // Handle Exercises & Sets
          // Strategy: Delete existing workout exercises and re-create to handle edits
          await prisma.workoutExercise.deleteMany({
            where: { workoutId: workout.id }
          })

          for (const [exIndex, hevyExercise] of hevyWorkout.exercises.entries()) {
            // 1. Ensure Exercise Exists (Template)
            let exercise = await prisma.exercise.findUnique({
              where: { externalId: hevyExercise.exercise_template_id }
            })

            if (!exercise) {
              try {
                // Fetch template details
                const template = await fetchHevyExerciseTemplate(
                  apiKey,
                  hevyExercise.exercise_template_id
                )
                exercise = await prisma.exercise.create({
                  data: {
                    externalId: template.id,
                    title: template.title,
                    type: template.type,
                    primaryMuscle: template.primary_muscle_group,
                    secondaryMuscles: template.secondary_muscle_groups
                  }
                })
              } catch (e) {
                // Fallback if template fetch fails
                exercise = await prisma.exercise.create({
                  data: {
                    externalId: hevyExercise.exercise_template_id,
                    title: hevyExercise.title || 'Unknown Exercise'
                  }
                })
              }
            }

            // 2. Create WorkoutExercise
            const workoutExercise = await prisma.workoutExercise.create({
              data: {
                workoutId: workout.id,
                exerciseId: exercise.id,
                order: hevyExercise.index,
                notes: hevyExercise.notes
              }
            })

            // 3. Create Sets
            for (const [setIndex, hevySet] of hevyExercise.sets.entries()) {
              await prisma.workoutSet.create({
                data: {
                  workoutExerciseId: workoutExercise.id,
                  order: hevySet.index,
                  type: hevySet.indicator ? hevySet.indicator.toUpperCase() : 'NORMAL', // normal -> NORMAL
                  weight: hevySet.weight_kg ? roundToTwoDecimals(hevySet.weight_kg) : null,
                  weightUnit: 'kg',
                  reps: hevySet.reps,
                  distanceMeters: hevySet.distance_meters,
                  durationSec: hevySet.duration_seconds,
                  rpe: hevySet.rpe
                }
              })
            }
          }
        }

        totalSynced += workouts.length

        // Safety limit or date check could be added here
        if (workouts.length < pageSize) {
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
    }
  }
})
