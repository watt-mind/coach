import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../server/api/websocket'
import {
  peerContext,
  pendingPeers,
  sendToUserLocal,
  WS_AUTH_DEADLINE_MS,
  WS_MAX_PENDING_PEERS
} from '../../../../server/utils/ws-state'

const h = vi.hoisted(() => ({ findUnique: vi.fn() }))

vi.mock('h3', () => ({ defineWebSocketHandler: (hooks: unknown) => hooks }))
vi.mock('../../../../server/utils/db', () => ({ prisma: { user: { findUnique: h.findUnique } } }))
vi.mock('../../../../server/utils/ws-auth', () => ({
  verifyWsToken: (token: string) => (token === 'valid' ? { userId: 'user-1', scopes: null } : null),
  wsAuthHasScopes: () => true
}))
vi.mock('../../../../server/utils/realtime-bus', () => ({ publishRealtimeEvent: vi.fn() }))
vi.mock('../../../../server/utils/realtime-logger', () => ({ logRealtimeEvent: vi.fn() }))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/services/chatService', () => ({ chatService: {} }))
vi.mock('../../../../server/utils/services/chatTurnService', () => ({ chatTurnService: {} }))

const ws = handler as any

function open() {
  const peer = { send: vi.fn(), close: vi.fn() }
  ws.open(peer)
  return peer
}
const say = (peer: any, text: string) => ws.message(peer, { text: () => text })
const authenticate = (peer: any, token = 'valid') =>
  say(peer, JSON.stringify({ type: 'authenticate', token }))

describe('websocket connection limits (CW-966)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.findUnique.mockResolvedValue({ deactivatedAt: null })
  })
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    pendingPeers.clear()
    peerContext.clear()
  })

  it('closes a socket that does not authenticate in time', async () => {
    const peer = open()
    await vi.advanceTimersByTimeAsync(WS_AUTH_DEADLINE_MS - 1)
    await say(peer, 'ping')
    await authenticate(peer, 'invalid')
    expect(peer.close).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)

    expect(peer.close).toHaveBeenCalledExactlyOnceWith(1008, 'Authentication timeout')
    expect(pendingPeers.size).toBe(0)
  })

  it('accepts a valid token after a failed attempt and keeps the socket', async () => {
    const peer = open()
    await authenticate(peer, 'invalid')
    await authenticate(peer)
    await vi.advanceTimersByTimeAsync(WS_AUTH_DEADLINE_MS * 10)

    expect(peer.close).not.toHaveBeenCalled()
    expect(sendToUserLocal('user-1', { type: 'run_update' })).toBe(1)
  })

  it('makes room by closing the oldest unauthenticated socket only', async () => {
    const member = open()
    await authenticate(member)
    const waiting = Array.from({ length: WS_MAX_PENDING_PEERS }, open)
    expect(waiting[0]!.close).not.toHaveBeenCalled()

    const newest = open()

    expect(waiting[0]!.close).toHaveBeenCalledTimes(1)
    expect(waiting[1]!.close).not.toHaveBeenCalled()
    expect(member.close).not.toHaveBeenCalled()
    expect(pendingPeers.size).toBe(WS_MAX_PENDING_PEERS)
    await authenticate(newest)
    expect(sendToUserLocal('user-1', { type: 'run_update' })).toBe(2)
  })

  it('keeps unauthenticated sockets out of deliveries', () => {
    open()
    expect(peerContext.size).toBe(0)
    expect(pendingPeers.size).toBe(1)
  })

  it('does not count or time out a socket that already closed', async () => {
    const peer = open()
    ws.close(peer)
    expect(pendingPeers.size).toBe(0)

    await vi.advanceTimersByTimeAsync(WS_AUTH_DEADLINE_MS)
    await authenticate(peer)

    expect(peer.close).not.toHaveBeenCalled()
    expect(peerContext.size).toBe(0)
  })
})
