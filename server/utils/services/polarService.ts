import { writeSyncStatus } from '../integration-sync-status'
import { isDeepStrictEqual } from 'node:util'
import { prisma } from '../db'
import type { Integration } from '@prisma/client'
import {
  listPolarExercises,
  listPolarSleeps,
  listPolarNightlyRecharges,
  fetchPolarSleep,
  isCompletePolarSleep,
  normalizePolarExercise,
  normalizePolarSleep,
  normalizePolarNightlyRecharge,
  ensureValidToken
} from '../polar'
import {
  IntegrationAuthError,
  isIntegrationAuthError,
  isIntegrationProviderError
} from '../integration-errors'
import { shouldIngestActivities, shouldIngestWellness } from '../integration-settings'
import { withProviderSnapshots } from '../repositories/providerSnapshots'
import { workoutRepository } from '../repositories/workoutRepository'
import { calculateWorkoutStress } from '../calculate-workout-stress'
import { wellnessRepository } from '../repositories/wellnessRepository'

export const polarService = {
  async syncUser(userId: string) {
    const results = { exercises: 0, sleeps: 0, recharges: 0 }
    const integration = await prisma.integration.findFirst({
      where: { userId, provider: 'polar' }
    })

    if (!integration || !integration.accessToken) {
      throw new Error('Polar integration not found')
    }

    // Ensure valid token
    const validIntegration = await ensureValidToken(integration)

    if (!(await writeSyncStatus(integration.id, { syncStatus: 'SYNCING' }))) return results

    const settings = (integration.settings as Record<string, any> | null) || {}
    const wellnessEnabled = shouldIngestWellness(settings)

    try {
      const steps: Array<[keyof typeof results, () => Promise<number>]> = []
      if (shouldIngestActivities('polar', integration.ingestWorkouts, settings)) {
        steps.push(['exercises', () => this.syncExercises(validIntegration)])
      }
      if (wellnessEnabled) {
        steps.push(['sleeps', () => this.syncSleep(validIntegration)])
        steps.push(['recharges', () => this.syncNightlyRecharge(validIntegration)])
      }

      // A failing part does not keep the others from being imported.
      const failures: unknown[] = []
      for (const [part, run] of steps) {
        try {
          results[part] = await run()
        } catch (error) {
          if (isIntegrationAuthError(error)) throw error
          console.warn(`[Polar] Failed to sync ${part}`, { userId, error })
          failures.push(error)
        }
      }

      // Polar answers 403 until the athlete accepts its consents, so trying again cannot help.
      const errors = failures.filter(
        (error) => !(isIntegrationProviderError(error) && error.statusCode === 403)
      )
      if (errors.length > 0) throw errors[0]
      if (failures.length > 0 && failures.length === steps.length) {
        throw new IntegrationAuthError({
          provider: 'polar',
          integrationId: integration.id,
          statusCode: 403,
          message:
            'Polar does not allow access to your data. Accept the consents in Polar Flow, then sync again.'
        })
      }

      // Update sync status
      await writeSyncStatus(integration.id, {
        lastSyncAt: new Date(),
        syncStatus: 'SUCCESS',
        errorMessage: null
      })
    } catch (error) {
      console.error('Polar sync error:', error)
      const recorded = await writeSyncStatus(
        integration.id,
        {
          syncStatus: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Unknown error'
        },
        { ingestionFailed: true }
      )
      if (!recorded) return results
      throw error
    }

    return results
  },

  async syncExercises(integration: Integration) {
    const exercises = await listPolarExercises(integration)
    let count = 0

    for await (const { item: exercise, existing } of withProviderSnapshots(
      integration.userId,
      'polar',
      exercises
    )) {
      if (existing && isDeepStrictEqual(existing.rawJson, exercise)) continue

      const normalized = normalizePolarExercise(exercise, integration.userId)
      // normalizePolarExercise returns an object suitable for Prisma create
      // but might need some tweaking if it returns null
      if (!normalized) continue

      try {
        // Polar does not report ascent. Keep values obtained from another recording.
        const { elevationGain: _elevationGain, ...summary } = normalized
        const workout = existing
          ? (
              await workoutRepository.upsert(
                integration.userId,
                'polar',
                exercise.id,
                normalized,
                summary
              )
            ).record
          : await workoutRepository.create(normalized)
        count++
        try {
          await calculateWorkoutStress(workout.id, integration.userId)
        } catch (error) {
          console.error(`[Polar] Failed to calculate the training load of ${workout.id}`, error)
        }
      } catch (error) {
        // Written since the check above (overlapping sync, or a repeated id): already imported.
        if (existing || (error as { code?: string } | null)?.code !== 'P2002') throw error
      }
    }
    return count
  },

  async syncSleep(integration: Integration) {
    const sleepsList = await listPolarSleeps(integration)
    let count = 0
    let firstError: unknown = null

    for (const entry of sleepsList) {
      const isComplete = isCompletePolarSleep(entry)
      const sleepUrl = !isComplete && typeof entry.url === 'string' ? entry.url.trim() : ''
      if (!isComplete && !sleepUrl) {
        console.warn('[Polar] Skipping sleep entry without details URL', {
          userId: integration.userId,
          date: entry?.date
        })
        continue
      }

      try {
        const fullSleep = isComplete ? entry : await fetchPolarSleep(integration, sleepUrl)
        if (!fullSleep) continue

        const normalized = normalizePolarSleep(fullSleep, integration.userId)

        // Upsert wellness
        await wellnessRepository.upsert(
          integration.userId,
          normalized.date,
          normalized,
          normalized,
          'polar'
        )
        count++
      } catch (error) {
        if (isIntegrationAuthError(error)) throw error
        firstError ??= error
        console.warn('[Polar] Failed to ingest sleep entry', {
          userId: integration.userId,
          date: entry?.date,
          url: sleepUrl,
          error
        })
      }
    }

    // One bad night must not fail every sync while it stays in Polar's list.
    if (firstError && count === 0) throw firstError
    return count
  },

  async syncNightlyRecharge(integration: Integration) {
    const recharges = await listPolarNightlyRecharges(integration)
    let count = 0

    for (const recharge of recharges) {
      const normalized = normalizePolarNightlyRecharge(recharge, integration.userId)
      // The night's own score is more exact, and each sync would switch between the two.
      const stored = await wellnessRepository.getByDate(integration.userId, normalized.date)
      const raw = stored?.rawJson as Record<string, unknown> | null
      const previousEstimate =
        raw?.sleep_score == null && (raw?.sleep_charge_status != null || raw?.sleep_charge != null)
      if (stored?.sleepScore != null && !previousEstimate) normalized.sleepScore = null

      await wellnessRepository.upsert(
        integration.userId,
        normalized.date,
        normalized,
        normalized,
        'polar',
        { initialRecord: stored }
      )
      count++
    }
    return count
  }
}
