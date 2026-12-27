import { queue } from '@trigger.dev/sdk/v3'

/**
 * User Analysis Queue
 *
 * This queue ensures that each user can have at most 5 concurrent jobs running at a time.
 * Uses concurrencyKey to create a separate queue instance per user.
 *
 * Usage when triggering tasks:
 * ```typescript
 * await analyzeWorkoutTask.trigger(
 *   { workoutId: "123" },
 *   { concurrencyKey: userId }
 * );
 * ```
 *
 * The concurrencyKey creates a separate queue for each unique user ID,
 * each with its own concurrency limit of 5.
 */
export const userAnalysisQueue = queue({
  name: 'user-analysis',
  concurrencyLimit: 5
})

/**
 * User Reports Queue
 *
 * This queue handles report generation tasks with per-user concurrency control.
 * Each user gets their own queue instance with a limit of 5 concurrent jobs.
 */
export const userReportsQueue = queue({
  name: 'user-reports',
  concurrencyLimit: 5
})

/**
 * User Background Tasks Queue
 *
 * This queue handles background tasks like planning.
 * Each user gets their own queue instance with a limit of 5 concurrent jobs.
 */
export const userBackgroundQueue = queue({
  name: 'user-background',
  concurrencyLimit: 5
})

/**
 * User Deduplication Queue
 *
 * One run at a time per user (dispatch with concurrencyKey: userId). Overlapping runs would each
 * decide from workouts that the other one is changing. Further runs wait and start afterwards.
 */
export const userDeduplicationQueue = queue({
  name: 'user-deduplication',
  concurrencyLimit: 1
})

export const userPersonalBestsQueue = queue({
  name: 'user-personal-bests',
  concurrencyLimit: 1
})

/**
 * User Ingestion Queue
 *
 * This queue handles data ingestion tasks from external sources.
 * Each user gets their own queue instance with a limit of 5 concurrent jobs.
 */
export const userIngestionQueue = queue({
  name: 'user-ingestion',
  concurrencyLimit: 5
})

/**
 * Withings Ingestion Queue
 *
 * Withings meters requests per application, not per user, so this limit is global.
 * Never dispatch to it with a concurrencyKey: that would give each key its own limit.
 */
export const withingsIngestionQueue = queue({
  name: 'withings-ingestion',
  concurrencyLimit: 2
})

/**
 * Email Queue
 *
 * This queue handles outbound email delivery.
 * It uses a global concurrency limit to respect provider rate limits.
 */
export const emailQueue = queue({
  name: 'email-queue',
  concurrencyLimit: 10
})
