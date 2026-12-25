import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  clients: [] as any[],
  connectFails: false,
  subscribeFails: false,
  deferConnect: false,
  deferSubscribe: false
}))
vi.mock('ioredis', () => ({
  default: class extends EventEmitter {
    status = 'wait'
    options: any
    connect = vi.fn(async () => {
      if (state.connectFails) throw new Error('offline')
      this.status = 'connecting'
      this.emit('connect')
      if (state.deferConnect) {
        await new Promise<void>((resolve, reject) => {
          const ready = () => {
            this.off('close', close)
            resolve()
          }
          const close = () => {
            this.off('ready', ready)
            reject(new Error('closed'))
          }
          this.once('ready', ready)
          this.once('close', close)
        })
      }
      this.status = 'ready'
    })
    finishSubscribe = () => {}
    subscribe = vi.fn(async () => {
      if (state.subscribeFails) throw new Error('subscribe failed')
      if (state.deferSubscribe)
        await new Promise<void>((resolve) => {
          this.finishSubscribe = resolve
        })
      return 1
    })
    publish = vi.fn(async () => {
      if (this.status !== 'ready') throw new Error('offline')
      return 1
    })
    disconnect = vi.fn(() => {
      this.status = 'end'
      queueMicrotask(() => {
        this.emit('close')
        this.emit('end')
      })
    })
    constructor(_url: string, options: any) {
      super()
      this.options = options
      state.clients.push(this)
    }
  }
}))
vi.mock('../../../../server/utils/realtime-logger', () => ({
  logRealtimeEvent: vi.fn(),
  logRealtimeDisabled: vi.fn()
}))
let bus: typeof import('../../../../server/utils/realtime-bus')
const receive = (client: any, channel = 'app:realtime', originInstanceId = 'remote') =>
  client.emit(
    'message',
    channel,
    JSON.stringify({ originInstanceId, userId: 'user', data: { type: 'chat_update' } })
  )

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  state.clients = []
  state.connectFails = false
  state.subscribeFails = false
  state.deferConnect = state.deferSubscribe = false
  vi.stubEnv('REDIS_URL', 'redis://localhost/3')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('NITRO_BUILD', '')
  vi.stubEnv('REALTIME_CHANNEL_NAMESPACE', '')
  vi.stubEnv('HOSTNAME', 'local')
  bus = await import('../../../../server/utils/realtime-bus')
})
afterEach(async () => {
  await bus.stopRealtimeSubscription()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('realtime Redis lifecycle', () => {
  it('recovers repeated outages with one subscription and listener, preserving routing', async () => {
    const handler = vi.fn()
    await Promise.all([
      bus.startRealtimeSubscription(handler),
      bus.startRealtimeSubscription(handler)
    ])
    for (let i = 0; i < 3; i++) {
      const client = state.clients.at(-1)
      expect(client.subscribe).toHaveBeenCalledTimes(1)
      expect(client.listenerCount('message')).toBe(1)
      receive(client)
      receive(client, 'other')
      receive(client, 'app:realtime', 'local')
      client.emit('message', 'app:realtime', 'invalid')
      expect(handler).toHaveBeenCalledTimes(i + 1)
      expect(handler).toHaveBeenLastCalledWith({ userId: 'user', data: { type: 'chat_update' } })
      client.status = 'end'
      client.emit('end')
      expect(client.eventNames()).toEqual([])
      await vi.advanceTimersByTimeAsync(250)
    }
  })

  it.each(['connect', 'subscribe'])(
    'recovers initial %s failure with capped backoff and no start storms',
    async (failure) => {
      state.connectFails = failure === 'connect'
      state.subscribeFails = failure === 'subscribe'
      const handler = vi.fn()
      await bus.startRealtimeSubscription(handler)
      for (const delay of [250, 500, 1000, 2000, 4000, 8000, 10000, 10000]) {
        const count = state.clients.length
        await bus.startRealtimeSubscription(handler)
        await vi.advanceTimersByTimeAsync(delay - 1)
        expect(state.clients).toHaveLength(count)
        await vi.advanceTimersByTimeAsync(1)
        expect(state.clients).toHaveLength(count + 1)
      }
      state.connectFails = state.subscribeFails = false
      await vi.advanceTimersByTimeAsync(10000)
      receive(state.clients.at(-1))
      expect(handler).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps local websocket delivery during Redis failure', async () => {
    const { peerContext, sendToUser } = await import('../../../../server/utils/ws-state')
    const peer = { send: vi.fn() }
    peerContext.set(peer, { userId: 'user', scopes: null })
    state.connectFails = true
    try {
      await sendToUser('user', { type: 'chat_update' })
      expect(peer.send).toHaveBeenCalledWith(JSON.stringify({ type: 'chat_update' }))
    } finally {
      peerContext.clear()
    }
  })

  it('honors explicit namespace overrides', async () => {
    vi.stubEnv('REALTIME_CHANNEL_NAMESPACE', ' shared ')
    vi.resetModules()
    bus = await import('../../../../server/utils/realtime-bus')
    await bus.publishRealtimeEvent('user', {})
    expect(state.clients[0].publish).toHaveBeenCalledWith('app:realtime:shared', expect.any(String))
  })

  it('replaces ended publishers and fails softly during outage', async () => {
    await bus.publishRealtimeEvent('user', {})
    const first = state.clients[0]
    first.status = 'end'
    state.connectFails = true
    await expect(bus.publishRealtimeEvent('user', {})).resolves.toBeUndefined()
    state.connectFails = false
    await vi.advanceTimersByTimeAsync(250)
    await bus.publishRealtimeEvent('user', {})
    expect(state.clients.at(-1).publish).toHaveBeenCalledTimes(1)
    expect(first.eventNames()).toEqual([])
  })

  it('stop cancels recovery, cleans both clients, and allows explicit restart', async () => {
    await bus.startRealtimeSubscription(vi.fn())
    await bus.publishRealtimeEvent('user', {})
    state.clients[0].emit('end')
    await bus.stopRealtimeSubscription()
    await vi.advanceTimersByTimeAsync(60000)
    expect(state.clients).toHaveLength(2)
    for (const client of state.clients) {
      expect(client.status).toBe('end')
      expect(client.eventNames()).toEqual([])
    }
    await bus.startRealtimeSubscription(vi.fn())
    expect(state.clients).toHaveLength(3)
  })

  it('stop during connect cannot attach listeners or subscribe afterward', async () => {
    const handler = vi.fn()
    const start = bus.startRealtimeSubscription(handler)
    await bus.stopRealtimeSubscription()
    await start
    expect(state.clients[0].subscribe).not.toHaveBeenCalled()
    expect(state.clients[0].eventNames()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves internal connect settlement and isolates stop/start attempts', async () => {
    state.deferConnect = true
    const oldHandler = vi.fn()
    const oldStart = bus.startRealtimeSubscription(oldHandler)
    const oldClient = state.clients[0]
    expect(oldClient.status).toBe('connecting')
    expect(oldClient.listenerCount('ready')).toBe(1)
    const stopping = bus.stopRealtimeSubscription()
    // Bus listeners are gone, but ioredis must still observe close.
    expect(oldClient.listenerCount('close')).toBe(1)
    await stopping
    state.deferConnect = false
    const handler = vi.fn()
    await Promise.all([
      bus.startRealtimeSubscription(handler),
      bus.startRealtimeSubscription(handler)
    ])
    await vi.runAllTicks()
    await oldStart
    expect(oldClient.eventNames()).toEqual([])
    expect(oldClient.subscribe).not.toHaveBeenCalled()
    receive(state.clients[1])
    expect(handler).toHaveBeenCalledTimes(1)
    expect(oldHandler).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['stop', 'end'])(
    'settles pending subscribe on %s without disturbing replacement',
    async (mode) => {
      state.deferSubscribe = true
      const oldStart = bus.startRealtimeSubscription(vi.fn())
      await vi.advanceTimersByTimeAsync(0)
      const oldClient = state.clients[0]
      expect(oldClient.subscribe).toHaveBeenCalledTimes(1)
      if (mode === 'stop') await bus.stopRealtimeSubscription()
      else oldClient.emit('end')
      await oldStart
      state.deferSubscribe = false
      const handler = vi.fn()
      if (mode === 'end') await vi.advanceTimersByTimeAsync(250)
      await Promise.all([
        bus.startRealtimeSubscription(handler),
        bus.startRealtimeSubscription(handler)
      ])
      oldClient.finishSubscribe()
      await vi.advanceTimersByTimeAsync(0)
      expect(state.clients[1].subscribe).toHaveBeenCalledTimes(1)
      expect(state.clients[1].listenerCount('message')).toBe(1)
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('negative control: removing internal listeners strands a pending connect', async () => {
    const { default: Redis } = await import('ioredis')
    state.deferConnect = true
    const client = new Redis('redis://localhost')
    let settled = false
    void client.connect().then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )
    client.removeAllListeners()
    client.disconnect()
    await vi.runAllTicks()
    expect(settled).toBe(false)
  })

  it.each(['development', 'production'])('preserves %s channel names', async (environment) => {
    vi.stubEnv('NODE_ENV', environment)
    vi.stubEnv('NUXT_PORT', '3204')
    vi.stubEnv('NITRO_PORT', '')
    vi.resetModules()
    bus = await import('../../../../server/utils/realtime-bus')
    await bus.startRealtimeSubscription(vi.fn())
    expect(state.clients[0].subscribe).toHaveBeenCalledWith(
      environment === 'development' ? 'app:realtime:dev-db3-p3204' : 'app:realtime'
    )
  })

  it('logs the channel once per process', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('NUXT_PORT', '3204')
    vi.stubEnv('NITRO_PORT', '')
    vi.stubEnv('REDIS_URL', 'redis://user:secret@localhost/3')
    vi.resetModules()
    bus = await import('../../../../server/utils/realtime-bus')

    await bus.publishRealtimeEvent('user', {})
    await bus.publishRealtimeEvent('user', {})
    await bus.startRealtimeSubscription(vi.fn())

    expect(info.mock.calls).toEqual([
      ['[Realtime] pub/sub channel app:realtime:dev-db3-p3204 (NODE_ENV=development)']
    ])
    info.mockRestore()
  })

  it.each(['missing Redis', 'build'])('disables clients for %s', async (mode) => {
    vi.stubEnv(mode === 'build' ? 'NITRO_BUILD' : 'REDIS_URL', mode === 'build' ? '1' : '')
    vi.resetModules()
    bus = await import('../../../../server/utils/realtime-bus')
    await bus.startRealtimeSubscription(vi.fn())
    await bus.publishRealtimeEvent('user', {})
    expect(state.clients).toHaveLength(0)
    expect(bus.isRealtimeSubscribed()).toBe(false)
  })

  it('tracks subscription readiness and dispatches cross-instance signals', async () => {
    const statuses: boolean[] = []
    const offStatus = bus.onRealtimeSubscriptionStatus((connected) => statuses.push(connected))
    const signalHandler = vi.fn()
    const offSignal = bus.onRealtimeSignal('webhook_pending', signalHandler)
    const userHandler = vi.fn()

    expect(bus.isRealtimeSubscribed()).toBe(false)
    await bus.startRealtimeSubscription()
    expect(bus.isRealtimeSubscribed()).toBe(true)
    expect(statuses).toEqual([true])

    // A later user-event subscription attaches without creating a second client.
    await bus.startRealtimeSubscription(userHandler)
    expect(state.clients).toHaveLength(1)

    const client = state.clients[0]
    // Remote signal wakes listener and does not invoke user handler.
    client.emit(
      'message',
      'app:realtime',
      JSON.stringify({ originInstanceId: 'remote', signal: 'webhook_pending' })
    )
    // Own-instance signal is ignored.
    client.emit(
      'message',
      'app:realtime',
      JSON.stringify({ originInstanceId: 'local', signal: 'webhook_pending' })
    )
    expect(signalHandler).toHaveBeenCalledTimes(1)
    expect(userHandler).not.toHaveBeenCalled()

    await bus.publishRealtimeSignal('chat_turn_queued')
    expect(state.clients[1].publish).toHaveBeenCalledWith(
      'app:realtime',
      JSON.stringify({ originInstanceId: 'local', signal: 'chat_turn_queued' })
    )

    client.status = 'end'
    client.emit('end')
    expect(bus.isRealtimeSubscribed()).toBe(false)
    expect(statuses).toEqual([true, false])

    offSignal()
    offStatus()
  })
})

describe('resolveChannelNamespace', () => {
  const resolve = (env: Record<string, string>) => {
    for (const name of ['REDIS_URL', 'NITRO_PORT', 'NUXT_PORT', 'PORT']) vi.stubEnv(name, '')
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    return bus.resolveChannelNamespace()
  }

  it.each(['', 'test', 'staging', 'production'])(
    'uses no namespace with NODE_ENV=%j',
    (NODE_ENV) => {
      expect(resolve({ NODE_ENV, REDIS_URL: 'redis://localhost/3', PORT: '3000' })).toBe('')
    }
  )

  it.each([
    [{}, 'dev'],
    [{ REDIS_URL: 'redis://localhost/3' }, 'dev-db3'],
    [{ REDIS_URL: 'redis://localhost/3?family=4', NUXT_PORT: '3204' }, 'dev-db3-p3204'],
    [{ NITRO_PORT: '3001', NUXT_PORT: '3002', PORT: '3003' }, 'dev-p3001'],
    [{ REALTIME_CHANNEL_NAMESPACE: '   ', PORT: '3003' }, 'dev-p3003']
  ])('derives the development namespace from %j', (env, expected) => {
    expect(resolve({ NODE_ENV: 'development', ...env })).toBe(expected)
  })

  it.each(['development', 'production'])('lets an explicit value win in %s', (NODE_ENV) => {
    expect(resolve({ NODE_ENV, REALTIME_CHANNEL_NAMESPACE: ' shared ' })).toBe('shared')
  })

  it('publishes to exactly app:realtime with a production environment', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('PORT', '3000')
    vi.resetModules()
    bus = await import('../../../../server/utils/realtime-bus')

    await bus.publishRealtimeEvent('user', {})

    expect(state.clients[0].publish).toHaveBeenCalledWith('app:realtime', expect.any(String))
  })
})
