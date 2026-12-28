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
