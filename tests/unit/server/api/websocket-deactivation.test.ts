import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../server/api/websocket'
import {
  ACCOUNT_DEACTIVATED_EVENT,
  APP_ACCESS_REVOKED_EVENT,
  COACHING_ACCESS_REVOKED_EVENT,
  peerContext,
  sendToUserLocal
} from '../../../../server/utils/ws-state'

const h = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findAppToken: vi.fn(),
  checkRelationship: vi.fn(),
  saveUserMessage: vi.fn(),
  createTurn: vi.fn(),
  enqueueTurn: vi.fn()
}))

vi.mock('../../../../server/utils/chat/open-turns', () => ({
  countOpenChatTurns: async () => 0
}))
vi.mock('h3', () => ({ defineWebSocketHandler: (hooks: unknown) => hooks }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: h.findUnique },
    oAuthToken: { findFirst: h.findAppToken },
    chatMessage: { update: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    checkRelationship: h.checkRelationship
  }
}))
vi.mock('../../../../server/utils/ws-auth', () => ({
  verifyWsToken: (token: string) => {
    if (token === 'acting') return { userId: 'user-1', scopes: null, actorId: 'coach-1' }
    if (token === 'coaching')
      return { userId: 'user-1', scopes: null, actorId: 'coach-1', isCoaching: true }
    if (token === 'app') return { userId: 'user-1', scopes: ['chat:write'], appId: 'app-1' }
    return token === 'valid' ? { userId: 'user-1', scopes: null } : null
  },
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

function open(token = 'valid') {
  const peer = { send: vi.fn(), close: vi.fn() }
  ws.open(peer)
  const say = (data: unknown) => ws.message(peer, { text: () => JSON.stringify(data) })
  return {
    peer,
    authenticate: () => say({ type: 'authenticate', token }),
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

  it('closes a socket opened while viewing as the user when the viewer is deactivated', async () => {
    const socket = open('acting')
    const own = open()
    await socket.authenticate()
    await own.authenticate()

    sendToUserLocal('coach-1', { type: ACCOUNT_DEACTIVATED_EVENT })

    expect(socket.peer.close).toHaveBeenCalled()
    expect(own.peer.close).not.toHaveBeenCalled()
  })

  it("does not deliver the viewer's other events to that socket", async () => {
    const socket = open('acting')
    await socket.authenticate()
    socket.peer.send.mockClear()

    sendToUserLocal('coach-1', { type: 'run_update' })

    expect(socket.peer.send).not.toHaveBeenCalled()
  })

  it.each(['authenticate', 'chat'])('refuses %s once the viewer is deactivated', async (stage) => {
    const socket = open('acting')
    const viewerDeactivated = async ({ where }: any) =>
      where.id === 'coach-1' ? deactivated : active
    if (stage === 'chat') await socket.authenticate()
    h.findUnique.mockImplementation(viewerDeactivated)
    await (stage === 'chat' ? socket.chat() : socket.authenticate())

    expect(socket.peer.close).toHaveBeenCalled()
    expect(h.createTurn).not.toHaveBeenCalled()
  })
})

describe('websocket of a connected app (CW-910)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    peerContext.clear()
    h.findUnique.mockResolvedValue(active)
    h.findAppToken.mockResolvedValue({ id: 'token-1' })
    h.saveUserMessage.mockResolvedValue({ id: 'message-1', content: 'Hi', createdAt: 'now' })
    h.createTurn.mockResolvedValue({ id: 'turn-1', status: 'QUEUED' })
  })

  it('works while the app has access', async () => {
    const socket = open('app')
    await socket.authenticate()
    await socket.chat()
    expect(h.findAppToken).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', appId: 'app-1' } })
    )
    expect(h.createTurn).toHaveBeenCalledTimes(1)
  })

  it.each(['authenticate', 'chat'])('refuses %s once the app is revoked', async (stage) => {
    const socket = open('app')
    if (stage === 'chat') await socket.authenticate()
    h.findAppToken.mockResolvedValue(null)
    await (stage === 'chat' ? socket.chat() : socket.authenticate())

    expect(socket.sent().at(-1)).toMatchObject({ type: 'error', code: 'ACCESS_REVOKED' })
    expect(socket.peer.close).toHaveBeenCalledExactlyOnceWith(1008, 'Access revoked')
    expect(h.createTurn).not.toHaveBeenCalled()
  })

  it.each([
    [{ type: APP_ACCESS_REVOKED_EVENT, appId: 'app-1' }],
    [{ type: ACCOUNT_DEACTIVATED_EVENT }]
  ])('closes a socket that is authenticating when %j arrives', async (event) => {
    const socket = open('app')
    const pending = socket.authenticate()
    sendToUserLocal('user-1', event)
    await pending

    expect(socket.peer.close).toHaveBeenCalledTimes(1)
    expect(socket.sent().map((message) => message.type)).not.toContain('authenticated')
    expect(peerContext.has(socket.peer)).toBe(false)
  })
})

describe('websocket coaching access', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    peerContext.clear()
    h.findUnique.mockResolvedValue(active)
    h.checkRelationship.mockResolvedValue(true)
    h.saveUserMessage.mockResolvedValue({ id: 'message-1', content: 'Hi', createdAt: 'now' })
    h.createTurn.mockResolvedValue({ id: 'turn-1', status: 'QUEUED' })
  })

  it('works while the coaching relationship is active', async () => {
    const socket = open('coaching')
    await socket.authenticate()
    await socket.chat()
    expect(h.checkRelationship).toHaveBeenCalledWith('coach-1', 'user-1')
    expect(h.createTurn).toHaveBeenCalledTimes(1)
  })

  it.each(['authenticate', 'chat'])(
    'refuses %s once the coaching relationship ends',
    async (stage) => {
      const socket = open('coaching')
      if (stage === 'chat') await socket.authenticate()
      h.checkRelationship.mockResolvedValue(false)
      await (stage === 'chat' ? socket.chat() : socket.authenticate())

      expect(socket.sent().at(-1)).toMatchObject({
        type: 'error',
        code: 'COACHING_ACCESS_REVOKED'
      })
      expect(socket.peer.close).toHaveBeenCalledExactlyOnceWith(1008, 'Access revoked')
      expect(h.createTurn).not.toHaveBeenCalled()
    }
  )

  it('closes only the revoked coach socket when coaching access is revoked', async () => {
    const coachSocket = open('coaching')
    const athleteSocket = open('valid')
    await coachSocket.authenticate()
    await athleteSocket.authenticate()

    sendToUserLocal('user-1', { type: COACHING_ACCESS_REVOKED_EVENT, actorId: 'coach-1' })

    expect(coachSocket.peer.close).toHaveBeenCalledExactlyOnceWith(1008, 'Access revoked')
    expect(athleteSocket.peer.close).not.toHaveBeenCalled()
  })
})
