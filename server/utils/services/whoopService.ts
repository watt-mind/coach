import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { getWellnessAnalysisInputs } from '../wellness'
import {
  SLEEP_DETAILS,
  athleteEditedFields,
  fieldSource,
  sleepSource,
  valueWithoutSource
} from '../wellness-edits'
import {
  fetchWhoopWorkout,
  fetchWhoopRecoveryWithSleep,
  normalizeWhoopWorkout,
  normalizeWhoopRecovery,
  resolveWhoopRecoveryDay
} from '../whoop'
import { calculateWorkoutStress, recalculateStressAfterDate } from '../calculate-workout-stress'
import { deduplicateAfterSync } from '../trigger-workout-deduplication'
import { normalizeTSS } from '../normalize-tss'
import { shouldIngestActivities, shouldIngestWellness } from '../integration-settings'
import { refreshFuelingAfterImport } from '../nutrition/refresh-stored-fueling'
import { workoutRepository } from '../repositories/workoutRepository'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { getUserTimezone, getStartOfDayUTC } from '../date'
import { triggerReadinessCheckIfNeeded } from './wellness-analysis'
import { resetPlanWithoutActivities } from '../planned-workout-linking'
import { promoteBestDuplicate } from '../duplicate-promotion'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { pbDetectionService, type ClearedBackfillMarker } from './pbDetectionService'

/** The wellness fields that normalizeWhoopRecovery fills, and the sleep details it can clear. */
const WHOOP_WELLNESS_FIELDS = [
  'hrv',
  'restingHr',
  'sleepSecs',
  'sleepHours',
  'sleepScore',
  'recoveryScore',
  'spO2',
  'respiration',
  'skinTemp',
  ...SLEEP_DETAILS
] as const

export const WhoopService = {
  /**
   * Sync a specific workout by ID
   */
  async syncWorkout(userId: string, workoutId: string) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'whoop'
        }
      }
    })

    if (!integration) {
      throw new Error(`Whoop integration not found for user ${userId}`)
    }

    if (
      !shouldIngestActivities(
        'whoop',
        integration.ingestWorkouts,
        (integration.settings as Record<string, any> | null) || {}
      )
    ) {
      console.log(`[WhoopService] Workout ingestion disabled for user ${userId}`)
      return
    }

    const workout = await fetchWhoopWorkout(integration, workoutId)
    if (!workout) {
      console.warn(`[WhoopService] Workout ${workoutId} not found`)
      return
    }

    const normalizedWorkout = normalizeWhoopWorkout(workout, userId)
    if (!normalizedWorkout) {
      // Might be unscored or invalid
      console.log(`[WhoopService] Workout ${workoutId} skipped (unscored/invalid)`)
      return
    }

    const { record } = await workoutRepository.upsert(
      userId,
      'whoop',
      normalizedWorkout.externalId,
      normalizedWorkout as any,
      normalizedWorkout as any
    )
    console.log(`[WhoopService] Upserted workout ${workoutId}`)

    try {
      const tssResult = await normalizeTSS(record.id, userId)
      if (tssResult.tss !== null) {
        await calculateWorkoutStress(record.id, userId)
      }
    } catch (error) {
      console.error(`[WhoopService] Failed to update the load of workout ${record.id}`, error)
    }
    await deduplicateAfterSync(userId)
  },

  /**
   * Delete a specific workout
   */
  async deleteWorkout(userId: string, workoutId: string) {
    let recalculateFrom: Date | null = null
    let promotedId: string | undefined
    let clearedMarker: ClearedBackfillMarker | undefined
    const pbTypes = await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      const workout = await tx.workout.findFirst({
        where: { userId, source: 'whoop', externalId: workoutId },
        select: { id: true, userId: true }
      })
      if (!workout) return []

      recalculateFrom = await promoteBestDuplicate(tx, workout, (promoted) => {
        promotedId = promoted
      })
      const pbTypes = await pbDetectionService.removeForWorkout(userId, workout.id, tx)
      const { plannedWorkoutId } = await tx.workout.delete({ where: { id: workout.id } })
      await resetPlanWithoutActivities(tx, plannedWorkoutId)
      if (pbTypes.length > 0 || promotedId) {
        clearedMarker = await pbDetectionService.clearBackfillMarker(userId, tx)
      }
      return pbTypes
    }, USER_LOCK_TRANSACTION)
    await pbDetectionService.rebuildAfterDeletion(userId, pbTypes, promotedId, clearedMarker)
    console.log(`[WhoopService] Deleted workout ${workoutId}`)

    if (recalculateFrom) {
      try {
        await recalculateStressAfterDate(userId, recalculateFrom)
      } catch (error) {
        console.error('[WhoopService] Failed to recalculate training load after delete:', error)
      }
    }
  },

  /**
   * Sync recovery (and sleep) data based on Sleep ID
   * (Whoop V2 webhooks use Sleep ID for recovery events)
   */
  async syncRecovery(userId: string, sleepId: string) {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'whoop'
        }
      }
    })

    if (!integration) {
      throw new Error(`Whoop integration not found for user ${userId}`)
    }

    if (!shouldIngestWellness((integration.settings as Record<string, any> | null) || {})) {
      console.log(`[WhoopService] Wellness ingestion disabled for user ${userId}`)
      return
    }

    // 1. Fetch Recovery and its Sleep in one flow
    const recoveryWithSleep = await fetchWhoopRecoveryWithSleep(integration, sleepId)
    if (!recoveryWithSleep) {
      console.warn(`[WhoopService] No recovery found for sleep ${sleepId}`)
      return
    }

    const { recovery, sleep } = recoveryWithSleep

    // 2. Normalize
    const timezone = await getUserTimezone(userId)
    const normalizedWellness = normalizeWhoopRecovery(recovery, userId, sleep, timezone)
    if (!normalizedWellness) {
      console.log(`[WhoopService] Wellness skipped for sleep ${sleepId} (unscored?)`)
      return
    }

    // 4. Upsert
    normalizedWellness.date = await resolveWhoopRecoveryDay(
      userId,
      recovery,
      normalizedWellness.date
    )
    await wellnessRepository.upsert(
      userId,
      normalizedWellness.date,
      normalizedWellness as any,
      normalizedWellness as any,
      'whoop'
    )
    console.log(
      `[WhoopService] Upserted wellness for date ${normalizedWellness.date.toISOString()}`
    )
  },

  /**
   * Remove the values of a deleted recovery and its sleep. What the athlete entered and what
   * another device recorded for the day stays.
   */
  async deleteRecovery(userId: string, sleepId: string) {
    const deleted = await prisma.$transaction(async (tx) => {
      // Locked until commit, so that an import cannot write between this read and the update.
      await tx.$queryRaw`SELECT "id" FROM "Wellness" WHERE "userId" = ${userId} AND "rawJson"->'recovery'->>'sleep_id' = ${sleepId} FOR UPDATE`
      const rows = await tx.wellness.findMany({
        where: { userId, rawJson: { path: ['recovery', 'sleep_id'], equals: sleepId } }
      })

      for (const row of rows) {
        // Another provider can have stored its own `sleep` since.
        const { recovery, sleep, ...otherRaw } = row.rawJson as Record<string, any>
        if (sleep && sleep.id !== sleepId) otherRaw.sleep = sleep
        const history = Array.isArray(row.history) ? row.history : []
        const edited = athleteEditedFields(history, row)
        // An old import kept no history: only the values that WHOOP sent are certainly its own.
        const imported: Record<string, unknown> =
          history.length > 0 ? {} : (normalizeWhoopRecovery(recovery, userId, sleep) ?? {})

        const changes: Record<string, { old: unknown; new: unknown }> = {}
        for (const field of WHOOP_WELLNESS_FIELDS) {
          const current = (row as Record<string, any>)[field]
          if (edited.has(field)) continue
          // An empty field counts when WHOOP cleared it by replacing the night.
          const cleared =
            current === null &&
            (history as any[]).findLast(
              (entry) => entry?.changes !== 'created' && entry?.changes?.[field]
            )?.source === 'whoop'
          if (current === null && !cleared) continue
          const value =
            history.length > 0
              ? valueWithoutSource(history, field, current, 'whoop')
              : imported[field] === current
                ? null
                : current
          if (value !== current) changes[field] = { old: current, new: value }
        }

        // A night WHOOP owned goes back to whoever had it, also when no duration changes.
        const ownedNight = sleepSource(history) === 'whoop'
        // Also a value that another device had sent before WHOOP sent the same
        const ownsRecovery = WHOOP_WELLNESS_FIELDS.some(
          (field) => history.length > 0 && fieldSource(history, field) === 'whoop'
        )
        const previousOwner = ownedNight
          ? sleepSource(history.filter((entry: any) => entry?.source !== 'whoop'))
          : null

        const update: Prisma.WellnessUpdateInput = {
          ...(Object.fromEntries(
            Object.entries(changes).map(([field, { new: value }]) => [field, value])
          ) as Prisma.WellnessUpdateInput),
          rawJson: otherRaw
        }
        const isAnalysisOutdated =
          getWellnessAnalysisInputs(row) !== getWellnessAnalysisInputs({ ...row, ...update })

        await tx.wellness.update({
          where: { id: row.id },
          data: {
            ...update,
            // Always later than the value read, which wellnessRepository's guard compares.
            updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)),
            ...((ownedNight || ownsRecovery || Object.keys(changes).length > 0) && {
              history: [
                ...history,
                {
                  timestamp: new Date().toISOString(),
                  source: 'whoop',
                  changes,
                  isRemoval: true,
                  ...(ownedNight ? { sleepSource: previousOwner } : {})
                }
              ] as Prisma.InputJsonArray
            }),
            ...(isAnalysisOutdated && {
              aiAnalysisJson: Prisma.DbNull,
              aiAnalysisStatus: 'NOT_STARTED',
              aiAnalyzedAt: null
            })
          }
        })
      }
      return rows.length
    })
    console.log(`[WhoopService] Removed the recovery of sleep ${sleepId} from ${deleted} day(s)`)
  },

  /**
   * Process a single webhook event.
   */
  async processWebhookEvent(userId: string, type: string, payload: any) {
    const { id: resourceId } = payload // V2 uses 'id' (UUID)

    if (!resourceId) {
      return { handled: false, message: 'Missing resource ID in payload' }
    }

    switch (type) {
      case 'workout.updated':
        await refreshFuelingAfterImport(userId, 'WhoopWebhook', () =>
          WhoopService.syncWorkout(userId, resourceId)
        )
        break

      case 'workout.deleted':
        await refreshFuelingAfterImport(userId, 'WhoopWebhook', () =>
          WhoopService.deleteWorkout(userId, resourceId)
        )
        break

      case 'recovery.updated':
      case 'sleep.updated':
        // Both update the wellness record.
        // For recovery.updated, ID is Sleep UUID (V2).
        // For sleep.updated, ID is Sleep UUID.
        await WhoopService.syncRecovery(userId, resourceId)
        {
          const integration = await prisma.integration.findUnique({
            where: {
              userId_provider: {
                userId,
                provider: 'whoop'
              }
            },
            select: { settings: true }
          })

          if (shouldIngestWellness((integration?.settings as Record<string, any> | null) || {})) {
            await triggerReadinessCheckIfNeeded(userId)
          }
        }
        break

      case 'recovery.deleted':
      case 'sleep.deleted':
        // Both carry the sleep UUID, and WHOOP deletes a recovery together with its sleep.
        await WhoopService.deleteRecovery(userId, resourceId)
        break

      default:
        console.log(`[WhoopService] Unhandled webhook event type: ${type}`)
        return { handled: false, message: `Unhandled event type: ${type}` }
    }

    return { handled: true, message: `Processed ${type}` }
  }
}
