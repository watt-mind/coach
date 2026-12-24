import { streamsQueue } from './queue'

export type IntervalsStreamJobData = {
  provider: 'intervals-stream'
  userId: string
  workoutId: string
  activityId: string
}

/**
 * Read the streams of an activity again after it was updated.
 *
 * An update is skipped while a job for the activity is still waiting, because that job
 * will read the new streams anyway. A running job may already have read the old ones or
 * written its power summary, so BullMQ then starts one more job when it ends. This uses
 * a deduplication id instead of a job id: BullMQ ignores a new job while a finished one
 * with the same job id is still kept.
 */
export async function enqueueIntervalsStreamSync(input: {
  userId: string
  workoutId: string
  activityId: string
}) {
  await streamsQueue.add(
    'intervals-stream-sync',
    {
      provider: 'intervals-stream',
      userId: input.userId,
      workoutId: input.workoutId,
      activityId: input.activityId
    } satisfies IntervalsStreamJobData,
    {
      deduplication: { id: `intervals-stream-${input.activityId}`, keepLastIfActive: true }
    }
  )
}
