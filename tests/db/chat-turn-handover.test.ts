import { afterAll, beforeEach, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { chatTurnService } from '../../server/utils/services/chatTurnService'

const id = 'handover'
const seconds = (count: number) => new Date(Date.now() + count * 1000)
const turn = () => prisma.chatTurn.findUniqueOrThrow({ where: { id } })

beforeEach(async () => {
  await prisma.chatRoom.deleteMany({ where: { id } })
  await prisma.user.deleteMany({ where: { id } })
  await prisma.user.create({ data: { id, email: 'handover@example.test' } })
  await prisma.chatRoom.create({ data: { id, name: id } })
  await prisma.chatMessage.create({ data: { id, roomId: id, senderId: id, content: 'Hi' } })
  await prisma.chatTurn.create({
    data: {
      id,
      roomId: id,
      userId: id,
      userMessageId: id,
      lineageId: id,
      status: 'STREAMING',
      runId: 'run',
      lastHeartbeatAt: new Date()
    }
  })
})
afterAll(async () => {
  await prisma.chatRoom.deleteMany({ where: { id } })
  await prisma.user.deleteMany({ where: { id } })
  await prisma.$disconnect()
})

it('lets another copy start a handed over turn again, once the old one has ended (CW-1287)', async () => {
  await chatTurnService.handOverTurn(id, 'run', 20_000)

  // The old copy owns it no longer, and nobody takes it while that copy may still run a tool.
  expect((await chatTurnService.heartbeat(id, undefined, 'run')).count).toBe(0)
  expect(await chatTurnService.recoverStaleTurns(seconds(15))).toBe(0)
  expect(await chatTurnService.claimNextQueuedTurn('new')).toBeNull()

  expect(await chatTurnService.recoverStaleTurns(seconds(21))).toBe(1)
  expect(await turn()).toMatchObject({ status: 'QUEUED', runId: null })
})

it('does not repeat a change that the old copy started after the hand-over', async () => {
  await chatTurnService.handOverTurn(id, 'run', 20_000)
  await prisma.chatTurnToolExecution.create({
    data: {
      turnId: id,
      lineageId: id,
      toolCallId: 'call',
      toolName: 'create_planned_workout',
      argsHash: 'hash',
      idempotencyKey: 'key',
      status: 'STARTED'
    }
  })

  await chatTurnService.recoverStaleTurns(seconds(21))

  expect((await turn()).status).toBe('INTERRUPTED')
})

it('leaves a finished turn and one of another run alone', async () => {
  await chatTurnService.handOverTurn(id, 'other', 20_000)
  expect((await turn()).runId).toBe('run')

  await prisma.chatTurn.update({ where: { id }, data: { status: 'COMPLETED' } })
  await chatTurnService.handOverTurn(id, 'run', 20_000)
  expect((await turn()).runId).toBe('run')
})
