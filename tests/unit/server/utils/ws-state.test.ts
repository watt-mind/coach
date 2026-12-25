import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addPendingPeer,
  admitPeer,
  forgetPeer,
  peerContext,
  sendToUser,
  sendToUserLocal
} from '../../../../server/utils/ws-state'
import type { PeerContext } from '../../../../server/utils/ws-state'

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  log: vi.fn(),
  subscribe: vi.fn(),
  runner: vi.fn()
}))
vi.mock('../../../../server/utils/realtime-bus', () => ({
  publishRealtimeEvent: mocks.publish,
  isRealtimeBusEnabled: () => true,
  startRealtimeSubscription: mocks.subscribe,
  stopRealtimeSubscription: vi.fn()
}))
vi.mock('../../../../server/utils/realtime-logger', () => ({ logRealtimeEvent: mocks.log }))
vi.mock('../../../../server/utils/chat/turn-runner', () => ({ getChatTurnRunner: mocks.runner }))

const notification = { type: 'notification_new', notification: { title: 'Private workout' } }
function peer(scopes: PeerContext['scopes'], userId = 'user-1') {
  const socket = { send: vi.fn(), close: vi.fn() }
  peerContext.set(socket, { userId, scopes })
  return socket
}

beforeEach(() => {
  peerContext.clear()
  vi.clearAllMocks()
})
afterEach(() => {
  peerContext.clear()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('WebSocket notification delivery', () => {
  it.each([
    { scopes: ['workout:write'], allowed: false },
    { scopes: [], allowed: false },
    { scopes: undefined, allowed: false },
    { scopes: ['chat:read'], allowed: false },
    { scopes: ['profile:read'], allowed: true },
    // tokenHasScopes currently recognizes exact grants only.
    { scopes: ['profile:*'], allowed: false },
    { scopes: ['*'], allowed: false },
    { scopes: null, allowed: true }
  ])('checks notification grants: $scopes', ({ scopes, allowed }) => {
    const socket = peer(scopes)
    const otherUser = peer(scopes, 'user-2')
    expect(sendToUserLocal('user-1', notification)).toBe(allowed ? 1 : 0)
    expect(socket.send).toHaveBeenCalledTimes(allowed ? 1 : 0)
    if (allowed) expect(socket.send).toHaveBeenCalledWith(JSON.stringify(notification))
    expect(otherUser.send).not.toHaveBeenCalled()
  })

  it('keeps chat permission independent from notification permission', () => {
    const profile = peer(['profile:read'])
    const chat = peer(['chat:read'])
    const session = peer(null)
    for (const type of ['chat_message_upsert', 'chat_turn_status', 'chat_assistant_text_delta']) {
      expect(sendToUserLocal('user-1', { type })).toBe(2)
    }
    expect(profile.send).not.toHaveBeenCalled()
    expect(chat.send).toHaveBeenCalledTimes(3)
    expect(session.send).toHaveBeenCalledTimes(3)
  })

  it('gates direct publishing while forwarding to the bus for remote peers', async () => {
    const denied = peer(['workout:write'])
    const allowed = peer(['profile:read'])
    await sendToUser('user-1', notification)
    expect(denied.send).not.toHaveBeenCalled()
    expect(allowed.send).toHaveBeenCalledWith(JSON.stringify(notification))
    expect(mocks.publish).toHaveBeenCalledWith('user-1', notification)
    expect(mocks.log).toHaveBeenCalledWith(
      'ws',
      'local_deliver',
      expect.objectContaining({ deliveredCount: 1 })
    )
  })

  it('gates messages received by the actual plugin bus subscriber', async () => {
    vi.stubEnv('CHAT_TURN_RUNNER_ENABLED', 'false')
    vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
    const { default: plugin } = await import('../../../../server/plugins/chat-turn-runner')
    const denied = peer([])
    const allowed = peer(['profile:read'])
    const otherUser = peer(null, 'user-2')
    plugin({ hooks: { hookOnce: vi.fn() } } as any)
    const callback = mocks.subscribe.mock.calls[0]![0]
    callback({ userId: 'user-1', data: notification })
    expect(denied.send).not.toHaveBeenCalled()
    expect(allowed.send).toHaveBeenCalledWith(JSON.stringify(notification))
    expect(otherUser.send).not.toHaveBeenCalled()
    expect(mocks.log).toHaveBeenCalledWith(
      'ws',
      'local_deliver',
      expect.objectContaining({ deliveredCount: 1 })
    )
  })
})

describe('live events for connected apps (CW-910)', () => {
  const domainEvent = (entityType: string) => ({
    type: 'domain_event',
    channel: 'activity',
    event: { scope: 'calendar', entityType, entityId: 'entity-1', reason: 'updated' }
  })
  const runUpdate = { type: 'run_update', runId: 'run-1', output: { summary: 'Private' } }
  const mobileAppScopes = [
    ...[
      'profile',
      'workout',
      'health',
      'nutrition',
      'plan',
      'goal',
      'availability',
      'chat'
    ].flatMap((area) => [`${area}:read`, `${area}:write`]),
    'recommendation:read',
    'performance:read',
    'offline_access'
  ]

  it.each([
    { name: 'a workout', data: domainEvent('workout'), scope: 'workout:read' },
    { name: 'a planned workout', data: domainEvent('planned_workout'), scope: 'workout:read' },
    { name: 'a calendar note', data: domainEvent('calendar_note'), scope: null },
    { name: 'a bulk change', data: domainEvent('bulk'), scope: null },
    { name: 'a new entity type', data: domainEvent('invoice'), scope: null },
    { name: 'a domain event without details', data: { type: 'domain_event' }, scope: null },
    { name: 'a task run', data: runUpdate, scope: null },
    { name: 'a saved memory', data: { type: 'chat_memory_event', memories: [] }, scope: null },
    { name: 'a new event type', data: { type: 'something_new' }, scope: null },
    { name: 'a message without type', data: {}, scope: null }
  ])('sends $name only with the scope REST asks for: $scope', ({ data, scope }) => {
    const session = peer(null)
    const granted = peer(scope ? [scope] : mobileAppScopes)
    const otherScopes = peer(mobileAppScopes.filter((item) => item !== scope))
    const noScopes = peer([])
    const unknownScopes = peer(undefined)

    sendToUserLocal('user-1', data)

    expect(session.send).toHaveBeenCalledWith(JSON.stringify(data))
    expect(granted.send).toHaveBeenCalledTimes(scope ? 1 : 0)
    for (const socket of [otherScopes, noScopes, unknownScopes]) {
      expect(socket.send).not.toHaveBeenCalled()
    }
  })

  it('keeps every event that the mobile app handles', () => {
    const app = peer(mobileAppScopes)
    for (const type of ['chat_assistant_text_delta', 'chat_message_upsert', 'chat_turn_status']) {
      expect(sendToUserLocal('user-1', { type })).toBe(1)
    }
    expect(app.send).toHaveBeenCalledTimes(3)
  })
})

describe('a revoked app (CW-910)', () => {
  const revoked = { type: 'app_access_revoked', appId: 'app-1' }
  const appPeer = (appId: string | undefined, userId = 'user-1') => {
    const socket = peer(appId ? ['chat:read'] : null, userId)
    peerContext.get(socket)!.appId = appId
    return socket
  }

  it('disconnects the sockets that this app opened for this user only', () => {
    const own = [appPeer('app-1'), appPeer('app-1')]
    const others = [appPeer('app-2'), appPeer(undefined), appPeer('app-1', 'user-2')]

    sendToUserLocal('user-1', revoked)
    sendToUserLocal('user-1', { type: 'app_access_revoked' })
    sendToUserLocal('user-1', { type: 'chat_message_upsert' })

    for (const socket of own) {
      expect(socket.send).toHaveBeenCalledExactlyOnceWith(JSON.stringify(revoked))
      expect(socket.close).toHaveBeenCalledExactlyOnceWith(1008, 'Access revoked')
      expect(peerContext.has(socket)).toBe(false)
    }
    for (const socket of others) {
      expect(socket.send).not.toHaveBeenCalledWith(JSON.stringify(revoked))
      expect(socket.close).not.toHaveBeenCalled()
    }
  })

  it('reaches the other instances through the bus', async () => {
    vi.stubEnv('CHAT_TURN_RUNNER_ENABLED', 'false')
    vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
    const { default: plugin } = await import('../../../../server/plugins/chat-turn-runner')
    plugin({ hooks: { hookOnce: vi.fn() } } as any)

    await sendToUser('user-1', revoked)
    const [userId, data] = mocks.publish.mock.calls[0]!
    const remote = appPeer('app-1')
    mocks.subscribe.mock.calls[0]![0]({ userId, data: JSON.parse(JSON.stringify(data)) })

    expect(remote.close).toHaveBeenCalledTimes(1)
  })
})

describe('the end of all access of a user (CW-819, CW-1257)', () => {
  it.each(['account_deactivated', 'access_reset'])('%s disconnects them all', (type) => {
    const viewingAsOther = peer(null, 'user-2')
    peerContext.get(viewingAsOther)!.actorId = 'user-1'
    const own = [peer([]), peer(null), viewingAsOther]
    // A socket that is already broken must not keep its identity.
    own[0]!.send.mockImplementation(() => {
      throw new Error('gone')
    })
    const other = peer(null, 'user-2')

    sendToUserLocal('user-1', { type })

    for (const socket of own) {
      expect(socket.close).toHaveBeenCalledTimes(1)
      expect(peerContext.has(socket)).toBe(false)
    }
    expect(other.close).not.toHaveBeenCalled()
    expect(peerContext.has(other)).toBe(true)
  })
})

describe('Indexed peer delivery (Finding 18)', () => {
  it('tracks userId and actorId mutations after admitPeer and skips serialization when no peer matches', () => {
    const socket = { send: vi.fn(), close: vi.fn() }
    addPendingPeer(socket)
    const ctx = admitPeer(socket)!
    expect(peerContext.get(socket)).toBe(ctx)

    ctx.userId = 'user-42'
    ctx.scopes = null
    expect(sendToUserLocal('user-42', { type: 'chat_assistant_text_delta', textDelta: 'hi' })).toBe(
      1
    )
    expect(socket.send).toHaveBeenCalledTimes(1)

    // Unrelated user hits zero peers and skips JSON.stringify completely.
    const stringifySpy = vi.spyOn(JSON, 'stringify')
    expect(sendToUserLocal('user-absent', { type: 'chat_assistant_text_delta' })).toBe(0)
    expect(stringifySpy).not.toHaveBeenCalled()
    stringifySpy.mockRestore()

    // Forgetting the peer removes it from the index.
    forgetPeer(socket)
    expect(sendToUserLocal('user-42', { type: 'chat_assistant_text_delta' })).toBe(0)
  })
})
