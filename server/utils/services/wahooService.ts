import { withoutImpossibleValues } from '../impossible-import-values'
import { discardAdherenceIfRemeasured } from '../outdated-adherence'
import { keepManualEdits } from '../workout-edits'
import { lockImportedWorkout } from '../lock-imported-workout'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import { calculateWorkoutStress } from '../calculate-workout-stress'
import { prisma } from '../db'
import { workoutRepository } from '../repositories/workoutRepository'
import { shouldIngestActivities } from '../integration-settings'
import { refreshFuelingAfterImport } from '../nutrition/refresh-stored-fueling'
import { secretsMatch } from '../secret-compare'
import { deduplicateAfterSync } from '../trigger-workout-deduplication'
import { dispatchTask } from '../task-dispatcher'
import { normalizeWahooWorkout } from '../wahoo'
import { buildWahooSummaryUpdate, restoreWahooIdentity } from '../wahoo-identity'

const SYNC_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
// One run reads the requested window, so repeated events join the waiting run. The delay
// must not be shorter than the key lifetime, or a run could miss an event that joined it.
const SYNC_DELAY_MS = 2 * 60 * 1000
const SYNC_DELAY = `${SYNC_DELAY_MS / 1000}s`

let warnedAboutMissingKey = false

/**
 * Process a webhook event from Wahoo.
 *
 * With `WAHOO_WEBHOOK_KEY` the event is verified and its workout is saved directly. Without
 * it the event is only a signal to fetch recent workouts from Wahoo.
 */
export async function processWahooWebhookEvent(payload: any) {
  const { event_type, webhook_token, user, workout_summary } = payload

  const expectedToken = process.env.WAHOO_WEBHOOK_KEY
  if (!expectedToken && !warnedAboutMissingKey) {
    warnedAboutMissingKey = true
    console.warn(
      '[WahooService] WAHOO_WEBHOOK_KEY is not set: events start a sync instead of being saved directly'
    )
  }
  if (expectedToken && !secretsMatch(webhook_token, expectedToken)) {
    console.error('[WahooService] Invalid webhook token')
    return { handled: false, message: 'Invalid webhook token' }
  }

  console.log(`[WahooService] Processing ${event_type} for user ${user?.id}`)

  if (event_type === 'workout_summary') {
    if (!workout_summary || !user?.id) {
      return { handled: false, message: 'Missing workout_summary or user info' }
    }

    // Find the user integration
    const integration = await prisma.integration.findFirst({
      where: {
        provider: 'wahoo',
        externalUserId: String(user.id)
      }
    })

    if (!integration) {
      return { handled: false, message: `No integration found for Wahoo user ${user.id}` }
    }

    if (
      !shouldIngestActivities(
        'wahoo',
        integration.ingestWorkouts,
        integration.settings as Record<string, any> | null
      )
    ) {
      return { handled: true, message: 'Wahoo workout ingestion disabled' }
    }

    if (!expectedToken) {
      const { userId } = integration
      const now = Date.now()
      // Only a hint for which day to fetch. All saved values come from the provider.
      const starts = Date.parse(workout_summary.workout?.starts)
      const lateDay =
        starts < now - SYNC_WINDOW_MS ? new Date(starts).toISOString().slice(0, 10) : null
      await dispatchTask(
        'ingest-wahoo',
        {
          userId,
          startDate: lateDay
            ? `${lateDay}T00:00:00.000Z`
            : new Date(now - SYNC_WINDOW_MS).toISOString(),
          // Until the run starts, so that it covers the events that joined it.
          endDate: lateDay
            ? `${lateDay}T23:59:59.999Z`
            : new Date(now + SYNC_DELAY_MS).toISOString()
        },
        {
          idempotencyKey: `wahoo-webhook:${userId}:${lateDay ?? 'recent'}`,
          idempotencyKeyTTL: SYNC_DELAY,
          delay: SYNC_DELAY,
          concurrencyKey: userId,
          tags: [`user:${userId}`]
        }
      )
      return { handled: true, message: 'Triggered sync' }
    }

    // Reconstruct the WahooWorkout object as expected by normalizeWahooWorkout
    const wahooWorkout = {
      ...workout_summary.workout,
      workout_summary: workout_summary
    }

    const normalized = normalizeWahooWorkout(wahooWorkout, integration.userId)
    const stored = await restoreWahooIdentity(integration.userId, normalized.externalId)

    const update = await buildWahooSummaryUpdate(integration.userId, normalized, stored)

    await refreshFuelingAfterImport(integration.userId, 'WahooWebhook', async () => {
      const { workout, isAnalysisOutdated, releasedPlanId } = await prisma.$transaction(
        async (tx) => {
          const { userId } = integration
          const { externalId } = normalized
          await lockUser(tx, userId)
          // Read under the locks, as in `workoutRepository.upsert`
          const existing = await lockImportedWorkout(tx, userId, 'wahoo', externalId)
          const workout = await tx.workout.upsert({
            where: { userId_source_externalId: { userId, source: 'wahoo', externalId } },
            create: withoutImpossibleValues(normalized),
            update: keepManualEdits(withoutImpossibleValues(update, existing), existing)
          })
          await discardAdherenceIfRemeasured(existing, workout, tx)
          const isAnalysisOutdated = await workoutRepository.markAnalysisOutdatedIfRemeasured(
            existing,
            workout,
            tx
          )
          const releasedPlanId = await workoutRepository.releasePlanOfMovedImport(
            existing,
            workout,
            tx
          )
          return { workout, isAnalysisOutdated, releasedPlanId }
        },
        USER_LOCK_TRANSACTION
      )
      if (isAnalysisOutdated) await workoutRepository.announceUpdate(workout)
      if (releasedPlanId) await workoutRepository.announceReleasedPlan(workout, releasedPlanId)

      try {
        await calculateWorkoutStress(workout.id, integration.userId)
      } catch (error) {
        console.error('[WahooService] Failed to calculate the training load:', error)
      }
    })
    await deduplicateAfterSync(integration.userId)

    return { handled: true, message: `Processed workout_summary ${workout_summary.id}` }
  }

  return { handled: false, message: `Unhandled event type: ${event_type}` }
}
