import { readFileSync } from 'node:fs'
import { globSync } from 'glob'
import { resourceCatalog } from '@trigger.dev/core/v3'
import { describe, expect, it, vi } from 'vitest'
import {
  ensureTaskHandlersRegistered,
  getLoadedTaskDefinitions
} from '../../../../cli/worker/task-handler-loader'
import taskManifest from '../../../../server/utils/task-manifest.json' with { type: 'json' }
import {
  executeRegisteredTask,
  getRegisteredTaskIds,
  hasTaskHandler
} from '../../../../server/utils/task-registry'

const taskDefinitionPattern = /(?:\btask|schedules\.task)\(\{\s*id:\s*['"]([^'"]+)['"]/g
const directTriggerPattern =
  /\b(?:tasks|[A-Za-z_$][\w$]*Task)\.(?:trigger|triggerAndWait|batchTrigger|batchTriggerAndWait|triggerAndSubscribe)\s*\(/

describe('Redis task parity', () => {
  it('loads and registers every Trigger task definition', async () => {
    await ensureTaskHandlersRegistered()

    const sourceIds = globSync('trigger/*.ts')
      .flatMap((file) =>
        Array.from(readFileSync(file, 'utf8').matchAll(taskDefinitionPattern), (match) => match[1])
      )
      .sort()
    const loadedIds = getLoadedTaskDefinitions()
      .map((definition) => definition.id)
      .sort()
    const manifestIds = taskManifest.map((definition) => definition.id).sort()

    expect(sourceIds).toHaveLength(81)
    expect(new Set(sourceIds).size).toBe(sourceIds.length)
    expect(loadedIds).toEqual(sourceIds)
    expect(manifestIds).toEqual(sourceIds)
    expect(
      JSON.parse(
        JSON.stringify(getLoadedTaskDefinitions().sort((a, b) => a.id.localeCompare(b.id)))
      )
    ).toEqual([...taskManifest].sort((a, b) => a.id.localeCompare(b.id)))
    expect(getRegisteredTaskIds()).toEqual(sourceIds)
    expect(sourceIds.every(hasTaskHandler)).toBe(true)
  })

  it('preserves every declarative schedule', async () => {
    await ensureTaskHandlersRegistered()

    expect(
      Object.fromEntries(
        getLoadedTaskDefinitions()
          .filter((definition) => definition.schedule)
          .map((definition) => [definition.id, definition.schedule?.cron])
      )
    ).toEqual({
      'ai-cost-report-cron': '35 * * * *',
      'critical-fueling-alert-cron': '10 * * * *',
      'daily-recommendation-email-cron': '*/15 * * * *',
      'export-intervals-nutrition-cron': '*/15 * * * *',
      'finalize-daily-nutrition-cron': '10 2 * * *',
      'plan-proposals-cron': '15 * * * *',
      'poll-ultrahuman': '5 * * * *',
      'proactive-alerts-cron': '25 * * * *',
      'process-sync-queue': '*/15 * * * *',
      'reconcile-expired-store-plans-cron': '40 */6 * * *',
      'recover-stale-email-deliveries-cron': '*/15 * * * *',
      'sync-garmin-workouts-cron': '*/15 * * * *',
      'trial-ending-reminder-cron': '0 9 * * *',
      'weekly-summary-cron': '20 * * * *'
    })
  })

  it('executes a canonical task through the shared registry', async () => {
    await ensureTaskHandlersRegistered()
    await expect(executeRegisteredTask('hello-world', { message: 'Redis' })).resolves.toEqual({
      message: 'Hello, Redis!'
    })
  })

  it('tells a task when its run was queued (CW-1538)', async () => {
    await ensureTaskHandlersRegistered()
    const run = vi.spyOn(resourceCatalog.getTask('hello-world')!.fns, 'run')
    const createdAt = new Date('2026-12-28T10:00:00Z')
    await executeRegisteredTask('hello-world', { message: 'Redis' }, { createdAt })
    expect(run.mock.calls[0]![1]).toMatchObject({ ctx: { run: { createdAt } } })
    run.mockRestore()
  })

  it('does not bypass the dispatcher from task or server producers', () => {
    const allowed = new Set([
      'server/utils/task-dispatcher.ts',
      'server/utils/trigger-check.ts',
      'trigger/queues.ts'
    ])
    const bypasses = globSync(['cli/**/*.ts', 'server/**/*.ts', 'trigger/**/*.ts'])
      .filter((file) => !allowed.has(file))
      .filter((file) => directTriggerPattern.test(readFileSync(file, 'utf8')))

    expect(bypasses).toEqual([])
  })
})
