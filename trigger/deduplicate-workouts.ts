import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { prisma } from '../server/utils/db'
import {
  compareAgainSince,
  loadWorkoutsToDeduplicate
} from '../server/utils/workouts-to-deduplicate'
import { groupByRecording } from '../server/utils/repeated-uploads'
import { recalculateStressAfterDate } from '../server/utils/calculate-workout-stress'
import { shouldAutoDeduplicateWorkoutsAfterIngestion } from '../server/utils/ingestion-settings'
import { userDeduplicationQueue } from './queues'
import {
  DEDUPLICATE_WORKOUT_SELECT,
  deduplicationService
} from '../server/utils/services/deduplicationService'
import { GarminService } from '../server/utils/services/garminService'
import { enqueueAutomaticWorkoutAnalysesForUser } from '../server/utils/workout-analysis-enqueue'
import { withFuelingRefresh } from '../server/utils/nutrition/refresh-stored-fueling'

export { DEDUPLICATE_WORKOUT_SELECT }

/** A group as the athlete saw it: the workout to keep and all members, that one included. */
type ReviewedGroup = { bestWorkoutId: string; workoutIds: string[] }
type Payload = {
  userId: string
  dryRun?: boolean
  targetBestWorkoutIds?: string[]
  reviewedGroups?: ReviewedGroup[]
  /** Automatic deduplication is off: only look for workouts to analyze. */
  analysisOnly?: boolean
  /** Started by an import, so it only merges while the athlete has that switched on. */
  automatic?: boolean
}
type RunContext = { ctx: { attempt: { number: number }; run: { maxAttempts?: number } } }

function isReviewed(
  group: { bestWorkoutId: string; workouts: { id: string }[] },
  { bestWorkoutId, workoutIds }: ReviewedGroup
) {
  const reviewedIds = new Set(workoutIds)
  return (
    group.bestWorkoutId === bestWorkoutId &&
    group.workouts.length === reviewedIds.size &&
    group.workouts.every((w) => reviewedIds.has(w.id))
  )
}

export const deduplicateWorkoutsTask = task({
  id: 'deduplicate-workouts',
  maxDuration: 300,
  queue: userDeduplicationQueue,
  // Until the copies are hidden, a day counts each of them
  run: withFuelingRefresh('DeduplicateWorkouts', async (payload: Payload, context: RunContext) => {
    const { userId, dryRun = false, targetBestWorkoutIds, reviewedGroups } = payload

    // The task can be started with an email in place of the id
    logger.log('Starting workout deduplication', {
      userId: userId.includes('@') ? undefined : userId,
      dryRun,
      targetBestWorkoutIdsCount: targetBestWorkoutIds?.length
    })

    // Resolve userId - it might be an email, so look up the actual user ID
    let actualUserId = userId
    let analysisScanned = false

    try {
      // Check if userId looks like an email
      if (userId.includes('@')) {
        logger.log('userId appears to be an email, looking up user record')
        const user = await prisma.user.findUnique({
          where: { email: userId },
          select: { id: true }
        })

        if (!user) {
          logger.error('User not found with the given email')
          throw new Error('User not found with the given email')
        }

        actualUserId = user.id
        logger.log('Resolved user ID', { actualUserId })
      }

      // The run starts some time after the import, and the athlete can use the switch meanwhile.
      const analysisOnly = payload.automatic
        ? !(await shouldAutoDeduplicateWorkoutsAfterIngestion(actualUserId))
        : payload.analysisOnly
      if (analysisOnly) {
        analysisScanned = true
        const analysis = await enqueueAutomaticWorkoutAnalysesForUser(actualUserId)
        logger.log('🤖 [Auto-Analyze] Enqueue complete', analysis)
        return {
          success: true,
          duplicateGroups: 0,
          workoutsDeleted: 0,
          workoutsKept: 0,
          groupsSkipped: 0
        }
      }

      // Before the whole of a triathlon can get hidden, its parts need their share of its file.
      if (!dryRun) {
        await GarminService.splitWholeFiles(actualUserId)
      }

      const workouts = await loadWorkoutsToDeduplicate(prisma, actualUserId)

      logger.log(`Found ${workouts.length} workouts to analyze`, {
        userId: actualUserId,
        sampleWorkout: workouts[0]
          ? {
              id: workouts[0].id,
              source: workouts[0].source,
              date: workouts[0].date,
              plannedWorkoutId: workouts[0].plannedWorkoutId
            }
          : null
      })

      const since = compareAgainSince()
      const duplicateGroups = await groupByRecording(prisma, workouts, (all) =>
        deduplicationService.findDuplicateGroups(all, {
          compareAgainSince: since,
          automatic: !dryRun && !targetBestWorkoutIds && !reviewedGroups,
          leaveSettled: Boolean(payload.automatic)
        })
      )

      logger.log(`Identified ${duplicateGroups.length} duplicate groups`)

      if (dryRun) {
        logger.log('Dry run enabled - skipping updates and deletions')

        // Enrich groups with proposed link info
        const enrichedGroups = []
        for (const group of duplicateGroups) {
          const bestWorkout = group.workouts.find((w) => w.id === group.bestWorkoutId)
          let proposedLink = null

          // Check if best workout already has a link
          if (bestWorkout?.plannedWorkoutId) {
            // Already linked, no action needed unless we want to show it?
            // UI probably assumes no link if not provided.
          } else {
            // Check duplicates for link
            const duplicatesToDelete = group.toDelete // these are just IDs in the group structure? No, group.workouts has full objects.
            const duplicateWorkouts = group.workouts.filter((w) => group.toDelete.includes(w.id))

            const linkFromDuplicate = duplicateWorkouts.find(
              (w) => w.plannedWorkoutId && !w.autoLinkDisabledAt
            )

            if (linkFromDuplicate) {
              // We don't have the title easily unless we fetch it, but we have the ID
              // Let's fetch it for better UI
              const plan = await prisma.plannedWorkout.findUnique({
                where: { id: linkFromDuplicate.plannedWorkoutId },
                select: { id: true, title: true }
              })
              if (plan) proposedLink = plan
            } else if (!group.workouts.some((w) => w.autoLinkDisabledAt)) {
              // Check for new link
              const plan = await deduplicationService.findProposedLink(bestWorkout)
              if (plan) {
                proposedLink = { id: plan.id, title: plan.title, isNew: true }
              }
            }
          }

          enrichedGroups.push({
            ...group,
            proposedLink
          })
        }

        return {
          success: true,
          dryRun: true,
          duplicateGroups: enrichedGroups,
          workoutsDeleted: 0,
          workoutsKept: 0,
          groupsSkipped: 0
        }
      }

      let deletedCount = 0
      let keptCount = 0
      const skippedBestWorkoutIds: string[] = []

      if (reviewedGroups) {
        // Another run may have merged a group already. The others changed since the review.
        const workoutsById = new Map(workouts.map((w) => [w.id, w]))
        for (const reviewed of reviewedGroups) {
          if (duplicateGroups.some((group) => isReviewed(group, reviewed))) continue
          const alreadyMerged = reviewed.workoutIds.every((id) =>
            id === reviewed.bestWorkoutId
              ? workoutsById.has(id)
              : workoutsById.get(id)?.duplicateOf === reviewed.bestWorkoutId
          )
          if (!alreadyMerged) skippedBestWorkoutIds.push(reviewed.bestWorkoutId)
        }
      }

      for (const group of duplicateGroups) {
        if (reviewedGroups && !reviewedGroups.some((reviewed) => isReviewed(group, reviewed))) {
          logger.log(`Skipping group with bestWorkoutId ${group.bestWorkoutId} (not reviewed)`)
          continue
        }

        // If specific targets are requested, skip groups that don't match
        if (targetBestWorkoutIds && !targetBestWorkoutIds.includes(group.bestWorkoutId)) {
          logger.log(`Skipping group with bestWorkoutId ${group.bestWorkoutId} (not in selection)`)
          continue
        }

        logger.log(`Processing duplicate group:`, {
          workoutCount: group.workouts.length,
          bestWorkoutId: group.bestWorkoutId,
          duplicatesToMark: group.toDelete,
          sources: group.workouts.map((w) => w.source)
        })

        const result = await deduplicationService.mergeDuplicateGroup(group)
        if (result.skipped) skippedBestWorkoutIds.push(group.bestWorkoutId)
        deletedCount += result.deletedCount
        keptCount += result.keptCount
      }

      logger.log('Deduplication complete', {
        totalDeleted: deletedCount,
        totalKept: keptCount
      })

      // If any duplicates were found and processed, recalculate stress scores
      if (duplicateGroups.length > 0 && deletedCount > 0) {
        // Find the earliest date among all workouts in all duplicate groups
        let earliestDate = new Date()
        for (const group of duplicateGroups) {
          for (const workout of group.workouts) {
            const workoutDate = new Date(workout.date)
            if (workoutDate < earliestDate) {
              earliestDate = workoutDate
            }
          }
        }

        logger.log(`Triggering training stress recalculation after ${earliestDate.toISOString()}`)
        await recalculateStressAfterDate(actualUserId, earliestDate)
      }

      analysisScanned = true
      const analysis = await enqueueAutomaticWorkoutAnalysesForUser(actualUserId)
      logger.log('🤖 [Auto-Analyze] Enqueue complete', analysis)

      return {
        success: true,
        duplicateGroups: duplicateGroups.length,
        workoutsDeleted: deletedCount,
        workoutsKept: keptCount,
        groupsSkipped: skippedBestWorkoutIds.length,
        ...(reviewedGroups && { skippedBestWorkoutIds })
      }
    } catch (error) {
      logger.error('Error deduplicating workouts', { error })
      // The import left the analysis scan to this task, so it must not depend on the outcome. Another
      // attempt can still hide the copies first.
      const { ctx } = context
      const isLastAttempt = !(ctx.attempt.number < (ctx.run.maxAttempts ?? 1))
      if (isLastAttempt && !dryRun && !analysisScanned && !actualUserId.includes('@')) {
        try {
          await enqueueAutomaticWorkoutAnalysesForUser(actualUserId)
        } catch (scanError) {
          logger.error('Failed to enqueue automatic workout analysis', { error: scanError })
        }
      }
      throw error
    }
  })
})
