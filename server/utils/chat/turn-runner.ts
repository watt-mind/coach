import { randomUUID } from 'node:crypto'
import { executeChatTurn } from './turn-executor'
import { chatTurnService } from '../services/chatTurnService'
import { formatErrorForLog } from '../errorFormatter'

const DEFAULT_POLL_INTERVAL_MS = 250
const DEFAULT_RECOVERY_INTERVAL_MS = 30_000
const DEFAULT_CONCURRENCY = 2
/** Below Nitro's shutdown limit (30 s) and the stack's `stop_grace_period` (45 s). */
const SHUTDOWN_WAIT_MS = 25_000
/** From the hand-over on. By then the process was killed, also when it did not stop by itself. */
const HANDOVER_DELAY_MS = 20_000

class ChatTurnRunner {
  private readonly workerId = randomUUID()
  private readonly pollIntervalMs = Number(
    process.env.CHAT_TURN_POLL_INTERVAL_MS || DEFAULT_POLL_INTERVAL_MS
  )
  private readonly recoveryIntervalMs = Number(
    process.env.CHAT_TURN_RECOVERY_INTERVAL_MS || DEFAULT_RECOVERY_INTERVAL_MS
  )
  private readonly concurrency = Math.max(
    1,
    Number(process.env.CHAT_TURN_WORKER_CONCURRENCY || DEFAULT_CONCURRENCY)
  )

  private pumpTimer: ReturnType<typeof setInterval> | null = null
  private recoveryTimer: ReturnType<typeof setInterval> | null = null
  private readonly running = new Map<string, string | null>()
  private shutdownPromise: Promise<void> | null = null
  private pumping = false
  private recovering = false
  private started = false

  start() {
    if (this.started || this.shutdownPromise) return
    this.started = true

    this.pumpTimer = setInterval(() => {
      void this.pump()
    }, this.pollIntervalMs)

    this.recoveryTimer = setInterval(() => {
      void this.recoverStaleTurns()
    }, this.recoveryIntervalMs)

    void this.pump()
    void this.recoverStaleTurns()
  }

  stop() {
    if (this.pumpTimer) {
      clearInterval(this.pumpTimer)
      this.pumpTimer = null
    }

    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer)
      this.recoveryTimer = null
    }

    this.started = false
  }

  /**
   * Takes no more turns and waits for the running ones. Those that take too long are handed to
   * another copy of the app.
   */
  shutdown(waitMs = SHUTDOWN_WAIT_MS) {
    this.shutdownPromise ??= this.finishRunningTurns(waitMs)
    return this.shutdownPromise
  }

  private async finishRunningTurns(waitMs: number) {
    this.stop()
    const deadline = Date.now() + waitMs
    // A claim that was under way when the shutdown began can still add a turn.
    while ((this.running.size > 0 || this.pumping) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    for (const [turnId, runId] of this.running) {
      await chatTurnService.handOverTurn(turnId, runId, HANDOVER_DELAY_MS).catch((error) => {
        console.error('[ChatTurnRunner] Could not hand over a turn:', {
          turnId,
          error: formatErrorForLog(error)
        })
      })
    }
  }

  private async pump() {
    if (this.pumping || !this.started) return
    this.pumping = true

    try {
      while (this.started && this.running.size < this.concurrency) {
        const turn = await chatTurnService.claimNextQueuedTurn(this.workerId)
        if (!turn) break

        this.running.set(turn.id, turn.runId)
        void this.runTurn(turn.id, turn.runId)
      }
    } finally {
      this.pumping = false
    }
  }

  private async runTurn(turnId: string, runId?: string | null) {
    try {
      await executeChatTurn(turnId, runId)
    } catch (error) {
      console.error('[ChatTurnRunner] Turn execution failed:', {
        turnId,
        error: formatErrorForLog(error)
      })
    } finally {
      // The same turn can run here again after this run lost it.
      if (this.running.get(turnId) === runId) this.running.delete(turnId)
      void this.pump()
    }
  }

  private async recoverStaleTurns() {
    if (this.recovering) return
    this.recovering = true

    try {
      const recoveredCount = await chatTurnService.recoverStaleTurns(new Date(), this.workerId)
      if (recoveredCount > 0) {
        void this.pump()
      }
    } catch (error) {
      console.error('[ChatTurnRunner] Stale turn recovery failed:', error)
    } finally {
      this.recovering = false
    }
  }
}

declare global {
  var __coachWattzChatTurnRunner: ChatTurnRunner | undefined
}

export function getChatTurnRunner() {
  if (!globalThis.__coachWattzChatTurnRunner) {
    globalThis.__coachWattzChatTurnRunner = new ChatTurnRunner()
  }

  return globalThis.__coachWattzChatTurnRunner
}
