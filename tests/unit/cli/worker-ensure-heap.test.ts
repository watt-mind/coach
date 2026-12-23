import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  appendNodeOption,
  buildRelaunchArgs,
  getExitCode,
  hasMaxOldSpaceSize,
  WORKER_MAX_OLD_SPACE_SIZE_MB
} from '../../../cli/worker/ensure-heap'

describe('worker ensure-heap helpers', () => {
  it('detects an existing max-old-space-size flag', () => {
    expect(hasMaxOldSpaceSize('--max-old-space-size=8192')).toBe(true)
    expect(hasMaxOldSpaceSize('FOO=1 --max-old-space-size=4096')).toBe(true)
    expect(hasMaxOldSpaceSize('--inspect')).toBe(false)
    expect(hasMaxOldSpaceSize('')).toBe(false)
  })

  it('appends the heap flag without dropping existing NODE_OPTIONS', () => {
    expect(appendNodeOption('', `--max-old-space-size=${WORKER_MAX_OLD_SPACE_SIZE_MB}`)).toBe(
      `--max-old-space-size=${WORKER_MAX_OLD_SPACE_SIZE_MB}`
    )
    expect(
      appendNodeOption('--inspect', `--max-old-space-size=${WORKER_MAX_OLD_SPACE_SIZE_MB}`)
    ).toBe(`--inspect --max-old-space-size=${WORKER_MAX_OLD_SPACE_SIZE_MB}`)
  })

  it('preserves execArgv loader flags (e.g. tsx) when rebuilding the relaunch argv', () => {
    // Regression: tsx injects itself via execArgv, not argv. Dropping execArgv
    // on relaunch runs bare `node cli/worker/index.ts`, which cannot resolve
    // extensionless relative imports and fails with ERR_MODULE_NOT_FOUND.
    const execArgv = [
      '--require',
      '/app/node_modules/tsx/dist/preflight.cjs',
      '--import',
      'file:///app/node_modules/tsx/dist/loader.mjs'
    ]
    const argv = ['/usr/bin/node', 'cli/worker/index.ts', 'start']

    expect(buildRelaunchArgs(execArgv, argv)).toEqual([...execArgv, 'cli/worker/index.ts', 'start'])
  })

  it('drops only argv[0] (the node binary), keeping the rest of argv intact', () => {
    expect(buildRelaunchArgs([], ['/usr/bin/node', 'script.ts', 'foo', 'bar'])).toEqual([
      'script.ts',
      'foo',
      'bar'
    ])
  })
})

describe('worker parent process (CW-214)', () => {
  const root = resolve(__dirname, '../../..')
  let dir: string
  let script: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'worker-parent-'))
    script = join(dir, 'worker.mts')
    writeFileSync(
      script,
      `const { ensureWorkerHeapLimit } = await import(${JSON.stringify(
        pathToFileURL(join(root, 'cli/worker/ensure-heap.ts')).href
      )})
      await ensureWorkerHeapLimit()
      if (process.argv[2] === 'abort') process.abort()
      process.on('SIGTERM', () => setTimeout(() => {
        console.log('closed')
        process.exit(0)
      }, 200))
      setInterval(() => {}, 1000)
      console.log('ready')`
    )
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function run(mode: string, onOutput?: (output: string, kill: () => void) => void) {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test' }
    delete env.NODE_OPTIONS
    delete env.CW_WORKER_HEAP_READY
    const child = spawn(process.execPath, ['--import', 'tsx', script, mode], { cwd: root, env })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        output += chunk
        onOutput?.(output, () => child.kill('SIGTERM'))
      })
    }
    return new Promise<{ code: number | null; output: string }>((done) =>
      child.on('close', (code) => done({ code, output }))
    )
  }

  it('reports an aborted worker as exit code 134', async () => {
    const { code, output } = await run('abort')
    expect(code).toBe(134)
    expect(output).toContain('ended by SIGABRT (exit code 134)')
  })

  it('passes SIGTERM on and waits until the worker has closed', async () => {
    let sent = false
    const { code, output } = await run('run', (text, kill) => {
      if (sent || !text.includes('ready')) return
      sent = true
      kill()
    })
    expect(output).toContain('closed')
    expect(code).toBe(0)
  })

  it('keeps an ordinary exit code', () => {
    expect(getExitCode(0, null)).toBe(0)
    expect(getExitCode(3, null)).toBe(3)
    expect(getExitCode(null, 'SIGKILL')).toBe(137)
  })
})
