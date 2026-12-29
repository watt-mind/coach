import { afterAll, beforeEach, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('readBody', async (event: any) => event.body)

const id = 'retry-once'

vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'retry-once' })
}))
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'retry-once' } })
}))
vi.mock('../../server/utils/quotas/engine', () => ({ checkQuota: async () => {} }))
vi.mock('../../server/utils/quotas/http', () => ({ assertQuotaAllowed: async () => {} }))
vi.mock('../../server/utils/services/chatService', () => ({
  chatService: { validateRoomAccess: async () => {} }
}))

const { prisma } = await import('../../server/utils/db')
const retry = (await import('../../server/api/chat/turns/[id]/retry.post')).default as any
const resume = (await import('../../server/api/chat/turns/[id]/resume.post')).default as any
const editMessage = (await import('../../server/api/chat/messages/[id].patch')).default as any
const click = (turnId = id) => retry({ params: { id: turnId } })

const retries = () =>
  prisma.chatTurn.findMany({
    where: { roomId: id, id: { not: id } },
    orderBy: { createdAt: 'asc' }
  })

async function clear() {
  await prisma.chatRoom.deleteMany({ where: { id } })
  await prisma.user.deleteMany({ where: { id } })
}

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id, email: 'retry-once@example.test' } })
  await prisma.chatRoom.create({ data: { id, name: id } })
  await prisma.chatMessage.create({ data: { id, roomId: id, senderId: id, content: 'Hi' } })
  await prisma.chatTurn.create({
    data: { id, roomId: id, userId: id, userMessageId: id, lineageId: id, status: 'FAILED' }
  })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

it('asks the question once when Retry is clicked several times (CW-1342)', async () => {
  const answers = await Promise.all([click(), click(), click()])

  const [turn, ...others] = await retries()
  expect(others).toEqual([])
  expect(answers.map(({ turnId }) => turnId)).toEqual([turn!.id, turn!.id, turn!.id])

  const [question, ...copies] = await prisma.chatMessage.findMany({
    where: { roomId: id, id: { not: id } }
  })
  expect(copies).toEqual([])
  expect(question).toMatchObject({ content: 'Hi', turnId: turn!.id })
  expect(turn).toMatchObject({ status: 'QUEUED', retryOfTurnId: id, lineageId: id })
  // The history is read in the same transaction, so it has the copied question.
  expect((turn!.metadata as any).request.messages.at(-1).id).toBe(question!.id)
})

it('can retry again after the retry failed, from either answer', async () => {
  const first = await click()
  await prisma.chatTurn.update({ where: { id: first.turnId }, data: { status: 'FAILED' } })

  const second = await click()
  expect(second.turnId).not.toBe(first.turnId)
  expect((await click(first.turnId)).turnId).toBe(second.turnId)
  expect(await retries()).toHaveLength(2)
})

it.each(['Retry first', 'both at once'])(
  'answers once when the other tab clicks Resume: %s (CW-1344)',
  async (order) => {
    await prisma.chatTurn.update({ where: { id }, data: { status: 'INTERRUPTED' } })
    const clickResume = () => resume({ params: { id } })

    const answers =
      order === 'Retry first'
        ? [await click(), await clickResume()]
        : await Promise.all([click(), clickResume()])

    const active = await prisma.chatTurn.findMany({ where: { lineageId: id, status: 'QUEUED' } })
    expect(active).toHaveLength(1)
    expect(answers.map(({ turnId }) => turnId)).toEqual([active[0]!.id, active[0]!.id])
  }
)

it('hands over what the attempts of a retried message saved when it is edited (CW-1423)', async () => {
  const log = (turnId: string, toolName: string) =>
    prisma.chatTurnToolExecution.create({
      data: {
        turnId,
        lineageId: id,
        toolCallId: toolName,
        toolName,
        argsHash: toolName,
        idempotencyKey: toolName,
        status: 'COMPLETED',
        result: { success: true },
        metadata: { args: {} }
      }
    })
  await prisma.chatParticipant.create({ data: { userId: id, roomId: id } })
  await log(id, 'log_hydration_intake')
  const { turnId } = await click()
  await log(turnId, 'log_nutrition_meal')
  const { userMessageId } = await prisma.chatTurn.findUniqueOrThrow({ where: { id: turnId } })
  const edit = () =>
    editMessage({
      context: { params: { id: userMessageId } },
      params: { id: userMessageId },
      body: { content: 'Edited', regenerateFromEdit: true }
    })

  await expect(edit()).rejects.toMatchObject({ statusCode: 409 })
  await prisma.chatTurn.update({ where: { id: turnId }, data: { status: 'COMPLETED' } })
  await edit()

  expect(await prisma.chatTurn.findUnique({ where: { id: turnId } })).toBeNull()
  const { metadata } = await prisma.chatMessage.findUniqueOrThrow({ where: { id: userMessageId } })
  expect((metadata as any).keptChanges.map(({ toolName }: any) => toolName)).toEqual([
    'log_hydration_intake',
    'log_nutrition_meal'
  ])
})

it.each([
  ['Resume', 'log_hydration_intake', ['log_hydration_intake']],
  ['Retry', 'log_hydration_intake', ['log_hydration_intake']],
  ['Resume', 'get_nutrition_log', undefined]
])('%s names what %s already saved (CW-1543)', async (button, toolName, keptAdditions) => {
  await prisma.chatTurn.update({ where: { id }, data: { status: 'INTERRUPTED' } })
  await prisma.chatTurnToolExecution.create({
    data: {
      turnId: id,
      lineageId: id,
      toolCallId: toolName,
      toolName,
      argsHash: toolName,
      idempotencyKey: toolName,
      status: 'COMPLETED',
      result: { success: true, id: 'drink-1' },
      metadata: { args: { volume_ml: 500, logged_at: '08:00' } }
    }
  })

  const { turnId } = await (button === 'Resume' ? resume({ params: { id } }) : click())

  const turn = await prisma.chatTurn.findUniqueOrThrow({ where: { id: turnId } })
  const question = (turn.metadata as any).request.messages.at(-1)
  expect(question.metadata.keptAdditions).toEqual(keptAdditions)
  expect(question.content).toBe('Hi')
  expect(JSON.stringify(question.parts).includes('drink-1')).toBe(Boolean(keptAdditions))
  const saved = await prisma.chatMessage.findUniqueOrThrow({ where: { id: turn.userMessageId } })
  expect(Boolean((saved.metadata as any)?.keptChanges)).toBe(Boolean(keptAdditions))
})

it('forgets an automatic fact with the text it came from (CW-1543)', async () => {
  await prisma.chatParticipant.create({ data: { userId: id, roomId: id } })
  const fact = (content: string, sourceMessageIds: string[]) =>
    prisma.userMemory.create({
      data: {
        userId: id,
        scope: 'GLOBAL',
        category: 'PROFILE',
        source: 'AUTO',
        content,
        normalizedKey: content,
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        metadata: { sourceMessageIds }
      }
    })
  await fact('here', [id])
  await fact('both', [id, 'other'])

  await editMessage({
    context: { params: { id } },
    params: { id },
    body: { content: 'Edited', regenerateFromEdit: true }
  })

  const left = await prisma.userMemory.findMany({ where: { userId: id } })
  expect(left).toMatchObject([
    {
      content: 'both',
      metadata: { sourceMessageIds: ['other'] },
      updatedAt: new Date('2026-01-01T00:00:00Z')
    }
  ])
})
