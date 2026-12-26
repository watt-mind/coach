import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const events: string[] = []
let resolveShutdown: (() => void) | null = null

const runnerMock = {
  start: vi.fn(),
  stop: vi.fn(() => {
    events.push('runner.stop')
  }),
  shutdown: vi.fn(
    () =>
      new Promise<void>((resolve) => {
        events.push('runner.shutdown:start')
        resolveShutdown = () => {
          events.push('runner.shutdown:done')
          resolve()
        }
      })
  )
}

const isRealtimeBusEnabledMock = vi.fn(() => true)
const startRealtimeSubscriptionMock = vi.fn(async () => {})
const stopRealtimeSubscriptionMock = vi.fn(async () => {
  events.push('realtime.stop')
})
const closeQueuesMock = vi.fn(async () => {
  events.push('queues.close')
})
const closeDbMock = vi.fn(async () => {
  events.push('db.close')
})

vi.mock('../../../../server/utils/chat/turn-runner', () => ({
  getChatTurnRunner: () => runnerMock
}))
vi.mock('../../../../server/utils/realtime-bus', () => ({
  isRealtimeBusEnabled: () => isRealtimeBusEnabledMock(),
  startRealtimeSubscription: (...args: any[]) => (startRealtimeSubscriptionMock as any)(...args),
  stopRealtimeSubscription: () => stopRealtimeSubscriptionMock()
}))
vi.mock('../../../../server/utils/queue', () => ({
  closeQueues: () => closeQueuesMock()
}))
vi.mock('../../../../server/utils/db', () => ({
  closeDb: () => closeDbMock()
}))
vi.mock('../../../../server/utils/ws-state', () => ({
  sendToUserLocal: vi.fn()
}))

describe('chat-turn-runner Nitro plugin shutdown order', () => {
  const originalDefineNitroPlugin = (globalThis as any).defineNitroPlugin

  beforeEach(() => {
    events.length = 0
    resolveShutdown = null
    vi.clearAllMocks()
    ;(globalThis as any).defineNitroPlugin = (fn: any) => fn
  })

  afterEach(() => {
    if (originalDefineNitroPlugin === undefined) {
      delete (globalThis as any).defineNitroPlugin
    } else {
      ;(globalThis as any).defineNitroPlugin = originalDefineNitroPlugin
    }
    vi.resetModules()
  })

  it('waits for runner shutdown before stopping realtime and closing queues and DB', async () => {
    let closeHandler: (() => Promise<void>) | undefined
    const nitroApp = {
      hooks: {
        hookOnce: vi.fn((name: string, fn: () => Promise<void>) => {
          if (name === 'close') closeHandler = fn
        })
      }
    }

    const mod = await import('../../../../server/plugins/chat-turn-runner')
    mod.default(nitroApp as any)

    expect(closeHandler).toBeDefined()

    const closePromise = closeHandler!()
    await Promise.resolve()

    // Downstream pools must stay open while active turns are still finishing.
    expect(events).toEqual(['runner.shutdown:start'])
    expect(stopRealtimeSubscriptionMock).not.toHaveBeenCalled()
    expect(closeQueuesMock).not.toHaveBeenCalled()
    expect(closeDbMock).not.toHaveBeenCalled()

    resolveShutdown!()
    await closePromise

    expect(events).toEqual([
      'runner.shutdown:start',
      'runner.shutdown:done',
      'realtime.stop',
      'queues.close',
      'db.close'
    ])
  })
})
