import './init'
import { task } from '@trigger.dev/sdk/v3'
import { queueWorkoutInsightEmail } from '../server/utils/workout-insight-email'
import { emailQueue } from './queues'

export const queueWorkoutEmailTask = task({
  id: 'queue-workout-email',
  queue: emailQueue,
  maxDuration: 300,
  run: ({ workoutId }: { workoutId: string }) =>
    queueWorkoutInsightEmail({ workoutId, triggerType: 'on-workout-received' })
})
