import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { executeChatTurn } from '../../../../../server/utils/chat/turn-executor'
import { getChatTurnRunner } from '../../../../../server/utils/chat/turn-runner'
import { chatTurnService } from '../../../../../server/utils/services/chatTurnService'

vi.mock('../../../../../server/utils/chat/turn-executor', () => ({ executeChatTurn: vi.fn() }))
vi.mock('../../../../../server/utils/services/chatTurnService', () => ({
  chatTurnService: {
    claimNextQueuedTurn: vi.fn(),
    recoverStaleTurns: vi.fn(async () => 0),
    handOverTurn: vi.fn(async () => {})
  }
}))

let queue: { id: string; runId: string }[]
let finish: Record<string, () => void>

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  globalThis.__coachWattzChatTurnRunner = undefined
  queue = ['a', 'b', 'c'].map((id) => ({ id, runId: `run-${id}` }))
  finish = {}
  vi.mocked(chatTurnService.claimNextQueuedTurn).mockImplementation(
    async () => (queue.shift() ?? null) as any
  )
  vi.mocked(executeChatTurn).mockImplementation(
    (id) => new Promise((resolve) => (finish[id] = () => resolve({} as any)))
  )
})
afterEach(() => vi.useRealTimers())

it('waits for the running answers and takes no other one', async () => {
  const runner = getChatTurnRunner()
  runner.start()
  await vi.advanceTimersByTimeAsync(10)
  let ended = false
  void runner.shutdown().then(() => (ended = true))

  finish.a!()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(ended).toBe(false)
  finish.b!()
  await vi.advanceTimersByTimeAsync(200)

  expect(ended).toBe(true)
  expect(queue.map((turn) => turn.id)).toEqual(['c'])
  expect(chatTurnService.handOverTurn).not.toHaveBeenCalled()
})

it('hands over an answer that takes too long, also one claimed at the last moment', async () => {
  let claim!: (turn: any) => void
  vi.mocked(chatTurnService.claimNextQueuedTurn).mockReturnValueOnce(
    new Promise((resolve) => (claim = resolve))
  )
  const runner = getChatTurnRunner()
  runner.start()
  const shutdown = runner.shutdown()
  expect(runner.shutdown()).toBe(shutdown)
  claim({ id: 'late', runId: 'run-late' })

  await vi.advanceTimersByTimeAsync(25_200)
  await shutdown

  expect(vi.mocked(chatTurnService.handOverTurn).mock.calls).toEqual([['late', 'run-late', 20_000]])
  expect(queue).toHaveLength(3)
})

it('hands over a turn that came back here after its first run had lost it', async () => {
  queue = ['run-1', 'run-2'].map((runId) => ({ id: 'a', runId }))
  const ends: (() => void)[] = []
  vi.mocked(executeChatTurn).mockImplementation(
    () => new Promise((resolve) => ends.push(() => resolve({} as any)))
  )
  const runner = getChatTurnRunner()
  runner.start()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(ends).toHaveLength(2)
  ends[0]!()

  const shutdown = runner.shutdown()
  await vi.advanceTimersByTimeAsync(25_200)
  await shutdown

  expect(vi.mocked(chatTurnService.handOverTurn).mock.calls).toEqual([['a', 'run-2', 20_000]])
})
