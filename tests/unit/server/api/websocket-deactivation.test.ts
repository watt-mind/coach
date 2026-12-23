import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../server/api/websocket'
import { peerContext } from '../../../../server/utils/ws-state'

const h = vi.hoisted(() => ({
  findUnique: vi.fn(),
  saveUserMessage: vi.fn(),
  createTurn: vi.fn(),
  enqueueTurn: vi.fn()
}))

vi.mock('h3', () => ({ defineWebSocketHandler: (hooks: unknown) => hooks }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: h.findUnique }, chatMessage: { update: vi.fn() } }
}))
vi.mock('../../../../server/utils/ws-auth', () => ({
  verifyWsToken: (token: string) => (token === 'valid' ? { userId: 'user-1', scopes: null } : null),
  wsAuthHasScopes: () => true
}))
vi.mock('../../../../server/utils/realtime-bus', () => ({ publishRealtimeEvent: vi.fn() }))
vi.mock('../../../../server/utils/realtime-logger', () => ({ logRealtimeEvent: vi.fn() }))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/services/chatService', () => ({
  chatService: {
    validateRoomAccess: vi.fn(),
    resolveReplyToId: vi.fn(),
    saveUserMessage: h.saveUserMessage
  }
}))
vi.mock('../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    findLatestTurnForMessage: vi.fn().mockResolvedValue(null),
    buildStableRequestMessages: vi.fn().mockResolvedValue([]),
    createTurn: h.createTurn,
    enqueueTurn: h.enqueueTurn
  }
}))

const ws = handler as any
const active = { deactivatedAt: null }
const deactivated = { deactivatedAt: new Date() }

function open() {
  const peer = { send: vi.fn(), close: vi.fn() }
  ws.open(peer)
  const say = (data: unknown) => ws.message(peer, { text: () => JSON.stringify(data) })
  return {
    peer,
    authenticate: () => say({ type: 'authenticate', token: 'valid' }),
    chat: () => say({ type: 'chat_message', roomId: 'room-1', content: 'Hi' }),
    sent: () => peer.send.mock.calls.map(([text]) => JSON.parse(text))
  }
}

describe('websocket account state (CW-819)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    peerContext.clear()
    h.findUnique.mockResolvedValue(active)
    h.saveUserMessage.mockResolvedValue({ id: 'message-1', content: 'Hi', createdAt: 'now' })
    h.createTurn.mockResolvedValue({ id: 'turn-1', status: 'QUEUED' })
  })

  it('queues a turn for an active user', async () => {
    const socket = open()
    await socket.authenticate()
    await socket.chat()
    expect(socket.sent().map((message) => message.type)).toEqual([
      'welcome',
      'authenticated',
      'chat_message_saved',
      'chat_turn_queued'
    ])
    expect(socket.peer.close).not.toHaveBeenCalled()
  })

  it('handles a message sent right behind the authentication', async () => {
    const socket = open()
    await Promise.all([socket.authenticate(), socket.chat()])
    expect(h.createTurn).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['deactivated', deactivated],
    ['deleted', null]
  ])('refuses a chat message once the account is %s', async (_name, account) => {
    const socket = open()
    await socket.authenticate()
    h.findUnique.mockResolvedValue(account)
    await socket.chat()

    expect(h.saveUserMessage).not.toHaveBeenCalled()
    expect(h.createTurn).not.toHaveBeenCalled()
    expect(socket.sent().at(-1)).toMatchObject({ type: 'error', code: 'ACCOUNT_DEACTIVATED' })
    expect(socket.peer.close).toHaveBeenCalledTimes(1)
    expect(peerContext.has(socket.peer)).toBe(false)
  })

  it.each([
    ['deactivated', deactivated],
    ['deleted', null]
  ])('does not authenticate a %s account', async (_name, account) => {
    h.findUnique.mockResolvedValue(account)
    const socket = open()
    await socket.authenticate()
    expect(socket.sent().at(-1)).toMatchObject({ code: 'ACCOUNT_DEACTIVATED' })
    expect(socket.peer.close).toHaveBeenCalledTimes(1)
    expect(peerContext.has(socket.peer)).toBe(false)
  })

  it('refuses the message when the account cannot be looked up', async () => {
    const socket = open()
    await socket.authenticate()
    h.findUnique.mockRejectedValue(new Error('db down'))
    await socket.chat()
    expect(h.saveUserMessage).not.toHaveBeenCalled()
    expect(socket.sent().at(-1)).toMatchObject({ type: 'error', code: 'CHAT_ERROR' })
  })

  it('does not bring back a socket that closed while authenticating', async () => {
    const socket = open()
    const pending = socket.authenticate()
    ws.close(socket.peer)
    await pending
    expect(peerContext.has(socket.peer)).toBe(false)
  })
})
