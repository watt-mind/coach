import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { executeChatTurn } from '../../../../../server/utils/chat/turn-executor'
import {
  DEFAULT_CONNECTED_POLL_INTERVAL_MS,
  getChatTurnRunner
} from '../../../../../server/utils/chat/turn-runner'
import { chatTurnService } from '../../../../../server/utils/services/chatTurnService'

const bus = vi.hoisted(() => ({
  connected: false,
  signalListeners: new Map<string, Set<() => void>>(),
  statusListeners: new Set<(connected: boolean) => void>()
}))

vi.mock('../../../../../server/utils/realtime-bus', () => ({
  isRealtimeSubscribed: () => bus.connected,
  onRealtimeSignal: (signal: string, fn: () => void) => {
    let set = bus.signalListeners.get(signal)
    if (!set) {
      set = new Set()
      bus.signalListeners.set(signal, set)
    }
    set.add(fn)
    return () => set!.delete(fn)
  },
  onRealtimeSubscriptionStatus: (fn: (connected: boolean) => void) => {
    bus.statusListeners.add(fn)
    return () => bus.statusListeners.delete(fn)
  }
}))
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
  bus.connected = false
  bus.signalListeners.clear()
  bus.statusListeners.clear()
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

describe('ChatTurnRunner wake-up and adaptive polling (Finding 11)', () => {
  it('uses 5 s safety poll when Redis is connected, wakes immediately on signal/local wake, and falls back to 250 ms when Redis drops', async () => {
    bus.connected = true
    queue = []
    const runner = getChatTurnRunner()
    runner.start()
    await vi.advanceTimersByTimeAsync(0)

    expect(runner.getPollIntervalMs()).toBe(DEFAULT_CONNECTED_POLL_INTERVAL_MS)
    const initialClaims = vi.mocked(chatTurnService.claimNextQueuedTurn).mock.calls.length

    // No 250 ms polling while Redis pub/sub is connected.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(vi.mocked(chatTurnService.claimNextQueuedTurn).mock.calls.length).toBe(initialClaims)

    // Local wake claims immediately.
    queue.push({ id: 'local-1', runId: 'run-local-1' })
    runner.wake()
    await vi.advanceTimersByTimeAsync(0)
    expect(executeChatTurn).toHaveBeenCalledWith('local-1', 'run-local-1')
    finish['local-1']!()
    await vi.advanceTimersByTimeAsync(0)

    // Cross-instance Redis signal wakes immediately.
    queue.push({ id: 'remote-1', runId: 'run-remote-1' })
    for (const listener of bus.signalListeners.get('chat_turn_queued') ?? []) listener()
    await vi.advanceTimersByTimeAsync(0)
    expect(executeChatTurn).toHaveBeenCalledWith('remote-1', 'run-remote-1')
    finish['remote-1']!()
    await vi.advanceTimersByTimeAsync(0)

    // Safety poll still runs at 5 s.
    const beforeSafety = vi.mocked(chatTurnService.claimNextQueuedTurn).mock.calls.length
    await vi.advanceTimersByTimeAsync(DEFAULT_CONNECTED_POLL_INTERVAL_MS)
    expect(vi.mocked(chatTurnService.claimNextQueuedTurn).mock.calls.length).toBeGreaterThan(
      beforeSafety
    )

    // When Redis disconnects, immediately fall back to 250 ms polling.
    bus.connected = false
    for (const listener of bus.statusListeners) listener(false)
    expect(runner.getPollIntervalMs()).toBe(250)

    const beforeFallback = vi.mocked(chatTurnService.claimNextQueuedTurn).mock.calls.length
    await vi.advanceTimersByTimeAsync(250)
    expect(vi.mocked(chatTurnService.claimNextQueuedTurn).mock.calls.length).toBeGreaterThan(
      beforeFallback
    )

    runner.stop()
  })
})
