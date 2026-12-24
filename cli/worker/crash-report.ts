import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * When V8 runs out of memory or native code aborts, the worker cannot report anything
 * itself, and its container is removed together with its logs (CW-482). So the parent
 * process tells Sentry, with the report that Node writes on a fatal error.
 */
export interface WorkerCrash {
  exitCode: number
  signal: NodeJS.Signals | null
  uptimeSeconds: number
}

/** Null when the disk is not writable: the worker has to start without a report too. */
export function createReportDirectory(): string | null {
  try {
    return mkdtempSync(join(tmpdir(), 'worker-report-'))
  } catch (error) {
    console.warn('[Worker] A crash will have no report:', error)
    return null
  }
}

/** The report holds no environment variables and no network addresses. */
export function getReportFlags(directory: string | null): string[] {
  if (!directory) return []
  return [
    '--report-on-fatalerror',
    '--report-exclude-env',
    '--report-exclude-network',
    `--report-directory=${directory}`
  ]
}

/** Only the fields that explain a crash. Null when Node wrote no report, as after SIGKILL. */
export function readCrashReport(directory: string | null) {
  if (!directory) return null
  try {
    const file = readdirSync(directory).find((name) => name.endsWith('.json'))
    if (!file) return null
    const report = JSON.parse(readFileSync(join(directory, file), 'utf8'))
    const mb = (bytes: unknown) => Math.round(Number(bytes) / (1024 * 1024))
    return {
      event: report.header?.event as string | undefined,
      nodeVersion: report.header?.nodejsVersion as string | undefined,
      heapUsedMb: mb(report.javascriptHeap?.usedMemory),
      heapLimitMb: mb(report.javascriptHeap?.memoryLimit),
      rssMb: mb(report.resourceUsage?.rss),
      javascriptStack: (report.javascriptStack?.stack ?? []).slice(0, 20) as string[],
      nativeStack: ((report.nativeStack ?? []) as { symbol?: string }[])
        .slice(0, 20)
        .map((frame) => frame.symbol)
    }
  } catch (error) {
    console.error('[Worker] Could not read the crash report:', error)
    return null
  }
}

export async function reportWorkerCrash(
  crash: WorkerCrash,
  directory: string | null
): Promise<void> {
  try {
    const report = readCrashReport(directory)
    // One line, so that it is easy to find in the logs.
    console.error('[Worker] Crash:', JSON.stringify({ ...crash, report }))
    if (!process.env.SENTRY_DSN) return

    // Loaded only now: this process otherwise just waits for the worker.
    const Sentry = await import('@sentry/node')
    const { SENTRY_DATA_COLLECTION } = await import('../../shared/sentry-data-collection')
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || 'development',
      defaultIntegrations: false,
      dataCollection: SENTRY_DATA_COLLECTION
    })
    const cause = crash.signal ?? `exit code ${crash.exitCode}`
    Sentry.captureMessage(`Worker process crashed: ${report?.event ?? cause}`, {
      level: 'fatal',
      fingerprint: ['worker-crash', cause, report?.event ?? ''],
      tags: { worker: 'process', exitCode: crash.exitCode },
      extra: { ...crash, commit: process.env.COMMIT_SHA, ...report }
    })
    await Sentry.flush(5000)
  } catch (error) {
    console.error('[Worker] Could not report the crash:', error)
  }
}

export function removeReportDirectory(directory: string | null): void {
  if (directory) rmSync(directory, { recursive: true, force: true })
}
