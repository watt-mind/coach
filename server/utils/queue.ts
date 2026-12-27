import 'dotenv/config'
import { Queue } from 'bullmq'
import IORedis from 'ioredis'
import { getRedisRetryDelay, shouldRecreateRedisConnection } from './redis-connection'

// Connection configuration for DragonflyDB/Redis
const envUrl = process.env.REDIS_URL
const connectionString = envUrl || 'redis://localhost:6379'

let connection: IORedis | null = null

let webhookQueueInstance: Queue | null = null
let pingQueueInstance: Queue | null = null
let streamsQueueInstance: Queue | null = null
let mainTaskQueueInstance: Queue | null = null

// Keep Redis lean: webhook jobs fan out heavily (bulk -> per-event) and otherwise accumulate forever.
export const WEBHOOK_JOB_OPTIONS = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 86_400, count: 5000 }
} as const

export const PING_JOB_OPTIONS = {
  removeOnComplete: { age: 3600, count: 100 },
  removeOnFail: { age: 86_400, count: 500 }
} as const

export const STREAM_JOB_OPTIONS = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 86_400, count: 2000 }
} as const

export const MAIN_TASK_JOB_OPTIONS = {
  removeOnComplete: { age: 86_400, count: 2000 },
  removeOnFail: { age: 604_800, count: 5000 }
} as const

function resetQueueInstances() {
  webhookQueueInstance = null
  pingQueueInstance = null
  streamsQueueInstance = null
  mainTaskQueueInstance = null
}

function createConnection() {
  const nextConnection = new IORedis(connectionString, {
    maxRetriesPerRequest: null, // Required by BullMQ
    retryStrategy: (times) => getRedisRetryDelay(times)
  })

  nextConnection.on('connect', () => {
    if (process.env.NODE_ENV === 'development' || process.env.DEBUG_REDIS) {
      const options = nextConnection.options
      const hasPassword = !!options.password
      console.log(
        `[Queue] Redis connected to ${options.host}:${options.port} (Password: ${hasPassword ? 'Yes' : 'No'})`
      )
    }
  })

  nextConnection.on('error', (err) => {
    if (!process.env.NITRO_BUILD) {
      console.warn('[Queue] Redis connection warning:', err.message)
    }
  })

  nextConnection.on('end', () => {
    resetQueueInstances()
  })

  return nextConnection
}

export function getRedisConnection() {
  if (!connection || shouldRecreateRedisConnection(connection.status)) {
    connection?.disconnect(false)
    connection = createConnection()
  }

  return connection
}

function getConnection() {
  return getRedisConnection()
}

function getWebhookQueueInstance() {
  const activeConnection = getConnection()
  if (!webhookQueueInstance) {
    webhookQueueInstance = new Queue('webhookQueue', {
      connection: activeConnection as any,
      skipVersionCheck: true,
      defaultJobOptions: WEBHOOK_JOB_OPTIONS
    })
  }
  return webhookQueueInstance
}

function getPingQueueInstance() {
  const activeConnection = getConnection()
  if (!pingQueueInstance) {
    pingQueueInstance = new Queue('pingQueue', {
      connection: activeConnection as any,
      skipVersionCheck: true,
      defaultJobOptions: PING_JOB_OPTIONS
    })
  }
  return pingQueueInstance
}

function getStreamsQueueInstance() {
  const activeConnection = getConnection()
  if (!streamsQueueInstance) {
    streamsQueueInstance = new Queue('streamsQueue', {
      connection: activeConnection as any,
      skipVersionCheck: true,
      defaultJobOptions: STREAM_JOB_OPTIONS
    })
  }
  return streamsQueueInstance
}

function getMainTaskQueueInstance() {
  const activeConnection = getConnection()
  if (!mainTaskQueueInstance) {
    mainTaskQueueInstance = new Queue('mainTaskQueue', {
      connection: activeConnection as any,
      skipVersionCheck: true,
      defaultJobOptions: MAIN_TASK_JOB_OPTIONS
    })
  }
  return mainTaskQueueInstance
}

function createQueueProxy(getInstance: () => Queue): Queue {
  return new Proxy({} as Queue, {
    get(_target, prop) {
      const instance = getInstance()
      const value = Reflect.get(instance, prop, instance)
      // Bind methods so BullMQ keeps `this` (connection/opts) on the real Queue.
      // Passing the Proxy as Reflect receiver breaks getters like `jobScheduler`.
      return typeof value === 'function' ? value.bind(instance) : value
    }
  })
}

export async function closeQueues() {
  const queues = [
    webhookQueueInstance,
    pingQueueInstance,
    streamsQueueInstance,
    mainTaskQueueInstance
  ].filter((queue): queue is Queue => queue !== null)
  resetQueueInstances()

  if (queues.length > 0) {
    await Promise.allSettled(queues.map((queue) => queue.close()))
  }

  const activeConnection = connection
  connection = null
  if (activeConnection) {
    try {
      if (activeConnection.status === 'ready' || activeConnection.status === 'connect') {
        await activeConnection.quit()
      } else {
        activeConnection.disconnect(false)
      }
    } catch {
      activeConnection.disconnect(false)
    }
  }
}

export const webhookQueue = createQueueProxy(getWebhookQueueInstance)
export const pingQueue = createQueueProxy(getPingQueueInstance)
export const streamsQueue = createQueueProxy(getStreamsQueueInstance)
export const mainTaskQueue = createQueueProxy(getMainTaskQueueInstance)

export const monitoredQueues = [
  { name: 'Webhook Queue', queue: webhookQueue },
  { name: 'Streams Queue', queue: streamsQueue },
  { name: 'Ping Queue', queue: pingQueue },
  { name: 'Main Task Queue', queue: mainTaskQueue }
]
