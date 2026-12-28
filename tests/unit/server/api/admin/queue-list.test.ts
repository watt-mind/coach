import { it, expect } from 'vitest'
import {
  monitoredQueues,
  mainTaskQueue,
  streamsQueue,
  pingQueue,
  webhookQueue
} from '../../../../../server/utils/queue'
it('monitors each task and integration queue once', () => {
  const queues = monitoredQueues.map((entry) => entry.queue)
  expect(queues).toHaveLength(4)
  for (const queue of [mainTaskQueue, streamsQueue, pingQueue, webhookQueue])
    expect(queues.includes(queue)).toBe(true)
})
