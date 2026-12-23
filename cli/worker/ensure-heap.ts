import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import {
  createReportDirectory,
  getReportFlags,
  removeReportDirectory,
  reportWorkerCrash
} from './crash-report'

export const WORKER_MAX_OLD_SPACE_SIZE_MB = 8192
const HEAP_FLAG = `--max-old-space-size=${WORKER_MAX_OLD_SPACE_SIZE_MB}`
const READY_MARKER = 'CW_WORKER_HEAP_READY'

/**
 * Ensure the worker process is launched with an elevated V8 old-space limit.
 * NODE_OPTIONS is only honored at process start, so we re-exec once when needed.
 * The production worker always gets a parent, which reports a crash of it (CW-482).
 * This process then stays as the parent of the worker: the promise never resolves
 * here, and the process ends with the worker.
 */
export async function ensureWorkerHeapLimit(): Promise<void> {
  if (process.env[READY_MARKER] === '1') return

  const nodeOptions = process.env.NODE_OPTIONS || ''
  const hasHeapLimit = hasMaxOldSpaceSize(nodeOptions)
  if (hasHeapLimit && !isProductionStart()) {
    process.env[READY_MARKER] = '1'
    return
  }

  const nextNodeOptions = hasHeapLimit ? nodeOptions : appendNodeOption(nodeOptions, HEAP_FLAG)

  // Re-execing under a file watcher would nest watchers; rely on package scripts / run.sh instead.
  if (isWatchInvocation()) {
    process.env.NODE_OPTIONS = nextNodeOptions
    process.env[READY_MARKER] = '1'
    console.warn(
      `[Worker] Heap limit not applied to this watch process. Relaunch with NODE_OPTIONS='${HEAP_FLAG}' or cli/worker/run.sh.`
    )
    return
  }

  process.env.NODE_OPTIONS = nextNodeOptions
  process.env[READY_MARKER] = '1'

  const reportDirectory = createReportDirectory()
  const startedAt = Date.now()
  const child = spawn(
    process.argv[0]!,
    buildRelaunchArgs([...process.execArgv, ...getReportFlags(reportDirectory)], process.argv),
    { stdio: 'inherit', env: process.env }
  )

  let stopping = false
  // `docker stop` only signals the main process. Without this the worker is killed
  // in the middle of its jobs instead of closing its queues.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      stopping = true
      child.kill(signal)
    })
  }

  const { code, signal } = await new Promise<{
    code: number | null
    signal: NodeJS.Signals | null
  }>((resolve) => {
    child.once('error', (error) => {
      console.error('[Worker] Failed to relaunch with elevated heap limit:', error)
      resolve({ code: 1, signal: null })
    })
    child.once('exit', (code, signal) => resolve({ code, signal }))
  })

  const exitCode = getExitCode(code, signal)
  if (exitCode !== 0) {
    console.error(
      `[Worker] Worker process ended ${signal ? `by ${signal}` : 'with an error'} (exit code ${exitCode})`
    )
  }
  // Uncaught errors end with code 1, and the worker reports those itself.
  if (exitCode >= 128 && !stopping) {
    await reportWorkerCrash(
      { exitCode, signal, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) },
      reportDirectory
    )
  }
  removeReportDirectory(reportDirectory)
  process.exit(exitCode)
}

/** The code a shell reports, so that an abort (V8 out of memory) still shows as 134 (CW-214). */
export function getExitCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (signal) return 128 + constants.signals[signal]
  return code ?? 1
}

export function hasMaxOldSpaceSize(nodeOptions: string): boolean {
  return /(?:^|\s)--max-old-space-size=\d+/.test(nodeOptions)
}

export function appendNodeOption(nodeOptions: string, flag: string): string {
  return `${nodeOptions} ${flag}`.trim()
}

/**
 * Build the argv for the relaunched process. Runtime loaders (e.g. tsx's
 * --require/--import hooks) are injected via execArgv, not argv — dropping
 * them relaunches under bare node, which cannot resolve our extensionless
 * relative TS imports and fails with ERR_MODULE_NOT_FOUND.
 */
export function buildRelaunchArgs(execArgv: readonly string[], argv: readonly string[]): string[] {
  return [...execArgv, ...argv.slice(1)]
}

function isProductionStart(): boolean {
  const command = process.argv[2] ?? 'start'
  return process.env.NODE_ENV === 'production' && command === 'start'
}

function isWatchInvocation(): boolean {
  if (process.execArgv.some((arg) => arg === '--watch' || arg.startsWith('--watch='))) {
    return true
  }
  return process.argv.includes('watch')
}
