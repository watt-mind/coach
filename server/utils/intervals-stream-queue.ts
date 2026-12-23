import { streamsQueue } from './queue'

export type IntervalsStreamJobData = {
  provider: 'intervals-stream'
  userId: string
  workoutId: string
  activityId: string
}

export function intervalsStreamJobId(activityId: string) {
  return `intervals-stream-${activityId}`
}

export async function enqueueIntervalsStreamSync(input: {
  userId: string
  workoutId: string
  activityId: string
}) {
  const jobId = intervalsStreamJobId(input.activityId)
  const existing = await streamsQueue.getJob(jobId)

  if (existing) {
    const state = await existing.getState()
    if (state !== 'completed' && state !== 'failed' && state !== 'unknown') {
      return
    }
    // BullMQ ignores a new job while a finished one with the same id is still kept
    // (an hour after success, a day after failure). The activity was just updated, so
    // its streams have to be read again. Removal fails only if the job is running again.
    await existing.remove().catch(() => undefined)
  }

  await streamsQueue.add(
    'intervals-stream-sync',
    {
      provider: 'intervals-stream',
      userId: input.userId,
      workoutId: input.workoutId,
      activityId: input.activityId
    } satisfies IntervalsStreamJobData,
    { jobId }
  )
}
