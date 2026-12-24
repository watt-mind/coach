import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import type { ReleaseConfig } from '../../../scripts/deploy/config'
import { finishStack, prepareStack, traefikLabels } from '../../../scripts/deploy/convert'
import { readSettings, writeSettings } from '../../../scripts/deploy/dokploy'
import { Release, UnconfirmedSwitch, imagesToTag } from '../../../scripts/deploy/release'
import type { Ask } from '../../../scripts/deploy/release'
import type { Answer } from '../../../scripts/deploy/smoke'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const timing = {
  pollMs: 0,
  startMs: 30,
  switchMs: 30,
  watchMs: 5,
  drainMs: 0,
  workerMs: 30,
  retryMs: 0
}

/** A stack that answers like the real one: a copy serves when it runs, visitors get the highest priority. */
function fakeStack(
  env: Record<string, string>,
  broken: { copy?: string; switched?: string } = {},
  clock = timing
) {
  const state = { env: { ...env }, titles: [] as string[], status: 'done' }
  /** Answers instead of the stack, for the questions it returns something for. */
  const faults: { answer?: (path: string, color?: string) => Answer | 'timeout' | undefined } = {}
  const ask: Ask = async (path, color) => {
    const fault = faults.answer?.(path, color)
    if (fault === 'timeout') throw new Error('timeout')
    if (fault) return fault
    const active = state.env.ACTIVE_COLOR
    const copy = color ?? active!
    const tag = copy === 'legacy' ? undefined : state.env[`${copy.toUpperCase()}_TAG`]
    const commit = tag?.replace('sha-', '')
    const running = copy === 'legacy' || state.env[`${copy.toUpperCase()}_REPLICAS`] === '1'
    const isBroken = color ? broken.copy === commit : broken.switched === commit
    if (!running || (commit && isBroken)) return { status: 503, body: '' }
    if (path === '/login') return { status: 200, body: '<div id="__nuxt">' }
    const release = copy === 'legacy' ? null : copy
    return { status: 200, body: JSON.stringify({ status: 'ok', commit, release }) }
  }
  const release = new Release(
    {
      read: async () => ({ env: writeSettings('', state.env), composeStatus: state.status }) as any,
      apply: async (changes, title) => {
        Object.assign(state.env, changes)
        state.titles.push(title)
      }
    },
    ask,
    clock,
    () => {}
  )
  return { state, release, faults }
}

const blocked: Answer = { status: 403, body: '', blocked: true }

const converted = {
  ACTIVE_COLOR: 'legacy',
  LEGACY_TAG: 'develop',
  WORKER_TAG: 'develop',
  BLUE_TAG: 'develop',
  GREEN_TAG: 'develop',
  BLUE_REPLICAS: '0',
  GREEN_REPLICAS: '0',
  BLUE_PRIORITY: '10',
  GREEN_PRIORITY: '10'
}

describe('a release', () => {
  it('starts the idle copy, switches, and stops the previous one', async () => {
    const { state, release } = fakeStack(converted)
    await release.release(A)
    await release.release(B)

    expect(state.env).toMatchObject({
      ACTIVE_COLOR: 'green',
      GREEN_TAG: `sha-${B}`,
      GREEN_REPLICAS: '1',
      GREEN_PRIORITY: '100',
      BLUE_TAG: `sha-${A}`,
      BLUE_REPLICAS: '0',
      BLUE_PRIORITY: '10',
      WORKER_TAG: `sha-${B}`
    })
  })

  it('never gives visitors a version that fails its checks', async () => {
    const { state, release } = fakeStack(converted, { copy: B })
    await release.release(A)
    await expect(release.release(B)).rejects.toThrow('Visitors were not affected')

    expect(state.titles.some((title) => title.startsWith('Switch to green'))).toBe(false)
    expect(state.env).toMatchObject({
      ACTIVE_COLOR: 'blue',
      GREEN_REPLICAS: '0',
      WORKER_TAG: `sha-${A}`
    })
  })

  it('keeps the last good version for a rollback after a failed release', async () => {
    const C = 'c'.repeat(40)
    const { state, release } = fakeStack(converted, { copy: C })
    await release.release(A)
    await release.release(B)
    await expect(release.release(C)).rejects.toThrow('Visitors were not affected')
    expect(state.env.BLUE_TAG).toBe(`sha-${A}`)
    await release.rollback()
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'blue', BLUE_TAG: `sha-${A}` })
  })

  it('goes back when the site fails after the switch', async () => {
    const { state, release } = fakeStack(converted, { switched: B })
    await release.release(A)
    await expect(release.release(B)).rejects.toThrow('Visitors get blue again')
    expect(state.env).toMatchObject({
      ACTIVE_COLOR: 'blue',
      BLUE_REPLICAS: '1',
      GREEN_REPLICAS: '0',
      WORKER_TAG: `sha-${A}`
    })
  })

  it('goes back to the service from before the conversion', async () => {
    const { state, release } = fakeStack(converted, { switched: A })
    await expect(release.release(A)).rejects.toThrow('Visitors get legacy again')
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'legacy', WORKER_TAG: 'develop' })
  })

  it('refuses a stack that is not converted, or busy', async () => {
    await expect(fakeStack({}).release.release(A)).rejects.toThrow('not converted')
    const { state, release } = fakeStack(converted)
    state.status = 'running'
    await expect(release.release(A)).rejects.toThrow('Another deployment')
  })
})

describe('a rollback', () => {
  it('starts the previous version again and moves visitors and the worker to it', async () => {
    const { state, release } = fakeStack(converted)
    await release.release(A)
    await release.release(B)
    await release.rollback()
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'blue', BLUE_TAG: `sha-${A}` })
    expect(state.env).toMatchObject({
      ACTIVE_COLOR: 'blue',
      BLUE_REPLICAS: '1',
      GREEN_REPLICAS: '0',
      WORKER_TAG: `sha-${A}`
    })
  })

  it('returns to the old service after the first release', async () => {
    const { state, release } = fakeStack(converted)
    await release.release(A)
    await release.rollback()
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'legacy', WORKER_TAG: 'develop' })
  })

  it('has nowhere to go once the old service is gone and there was one release', async () => {
    const { state, release } = fakeStack(converted)
    await release.release(A)
    state.env.LEGACY_TAG = ''
    await expect(release.rollback()).rejects.toThrow('no previous version')
    expect(state.env.ACTIVE_COLOR).toBe('blue')
  })
})

describe('a switch check that Cloudflare gets in the way of', () => {
  afterEach(() => vi.useRealTimers())

  /** Releases B over A, with these answers to the twenty questions after the switch. */
  async function releaseWith(answer: (poll: number) => Answer | 'timeout' | undefined) {
    const stack = fakeStack(converted, {}, { ...timing, pollMs: 10, switchMs: 200 })
    vi.useFakeTimers()
    const run = async (commit: string) => {
      const result = stack.release.release(commit).then(
        () => undefined,
        (error: Error) => error
      )
      await vi.runAllTimersAsync()
      return result
    }
    await run(A)
    let poll = 0
    stack.faults.answer = (path, color) =>
      !color && stack.state.titles.at(-1)?.startsWith('Switch to green')
        ? answer(poll++)
        : undefined
    return { ...stack, error: await run(B) }
  }

  it('stays unconfirmed when a long block ends in a timeout', async () => {
    const { state, error } = await releaseWith((poll) => (poll < 19 ? blocked : 'timeout'))

    expect(error).toBeInstanceOf(UnconfirmedSwitch)
    expect(state.env).toMatchObject({
      ACTIVE_COLOR: 'green',
      BLUE_REPLICAS: '1',
      GREEN_REPLICAS: '1'
    })
  })

  const old = { status: 200, body: JSON.stringify({ status: 'ok', commit: A, release: 'blue' }) }

  it.each([
    ['one answer of the old version', (poll: number) => (poll < 19 ? blocked : old)],
    ['one error', (poll: number) => (poll < 19 ? blocked : { status: 503, body: '' })],
    ['two bad answers', (poll: number) => (poll < 18 ? blocked : old)],
    [
      'one bad answer after many before it',
      (poll: number) => (poll > 5 && poll < 19 ? blocked : old)
    ]
  ])('stays unconfirmed when a long block ends in %s', async (_name, answer) => {
    const { state, error } = await releaseWith(answer)

    expect(error).toBeInstanceOf(UnconfirmedSwitch)
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'green', GREEN_REPLICAS: '1' })
  })

  it('goes back when a long block ends in three answers of the old version', async () => {
    const { state, error } = await releaseWith((poll) => (poll < 17 ? blocked : old))

    expect(error?.message).toContain('Visitors get blue again')
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'blue', GREEN_REPLICAS: '0' })
  })

  it('goes back when the old version answers until a block at the very end', async () => {
    const { state, error } = await releaseWith((poll) => (poll < 19 ? old : blocked))

    expect(error?.message).toContain('Visitors get blue again')
    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'blue', GREEN_REPLICAS: '0' })
  })
})

describe('a rollback after an unconfirmed switch', () => {
  /** A and then B were released, and both still run. */
  async function bothRunning() {
    const stack = fakeStack(converted)
    await stack.release.release(A)
    await stack.release.release(B)
    stack.state.env.BLUE_REPLICAS = '1'
    return stack
  }
  const unchanged = { ACTIVE_COLOR: 'green', BLUE_REPLICAS: '1', GREEN_REPLICAS: '1' }

  it('retries a login page that Cloudflare blocks', async () => {
    const { state, release, faults } = await bothRunning()
    let blocks = 2
    faults.answer = (path) => (path === '/login' && blocks-- > 0 ? blocked : undefined)

    await release.rollback()

    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'blue', GREEN_REPLICAS: '0' })
  })

  it('names Cloudflare and leaves the previous copy running when the block stays', async () => {
    const { state, release, faults } = await bothRunning()
    faults.answer = (path) => (path === '/login' ? blocked : undefined)

    await expect(release.rollback()).rejects.toThrow('Cloudflare stopped the check of the login')

    expect(state.env).toMatchObject(unchanged)
  })

  it('leaves the previous copy running when its health check fails', async () => {
    const { state, release, faults } = await bothRunning()
    faults.answer = (_path, color) => (color === 'blue' ? 'timeout' : undefined)

    await expect(release.rollback()).rejects.toThrow('did not become healthy')

    expect(state.env).toMatchObject(unchanged)
  })

  it('leaves the previous copy running when visitors cannot be moved to it', async () => {
    const { state, release, faults } = await bothRunning()
    faults.answer = (path, color) =>
      !color && state.env.ACTIVE_COLOR === 'blue' ? { status: 503, body: '' } : undefined

    await expect(release.rollback()).rejects.toThrow('Visitors get green again')

    expect(state.env).toMatchObject(unchanged)
  })

  it('still stops a copy that it had to start itself', async () => {
    const { state, release, faults } = await bothRunning()
    state.env.BLUE_REPLICAS = '0'
    faults.answer = (path) => (path === '/login' ? blocked : undefined)

    await expect(release.rollback()).rejects.toThrow('Cloudflare')

    expect(state.env).toMatchObject({ ACTIVE_COLOR: 'green', BLUE_REPLICAS: '0' })
  })
})

describe('the branch tags', () => {
  it('stay where they are while the old service still runs on them', async () => {
    const { state, release } = fakeStack(converted)
    await release.release(A)
    expect(imagesToTag(state.env)).toEqual({ commit: A, previous: '', branch: false })
    await release.release(B)
    expect(imagesToTag(state.env)).toEqual({ commit: B, previous: A, branch: false })

    state.env.LEGACY_TAG = ''
    await release.rollback()
    expect(imagesToTag(state.env)).toEqual({ commit: A, previous: B, branch: true })
  })
})

describe('the settings in Dokploy', () => {
  it('keeps every other line as it is', () => {
    const env = '# note\nSENTRY_DSN=https://a=b\nBLUE_TAG=old'
    const written = writeSettings(env, { BLUE_TAG: 'new' })
    expect(written).toBe('# note\nSENTRY_DSN=https://a=b\nBLUE_TAG=new\n')
    expect(readSettings(written)).toEqual({ SENTRY_DSN: 'https://a=b', BLUE_TAG: 'new' })
  })
})

const config: ReleaseConfig = {
  dokployUrl: 'https://dokploy.example',
  composeId: 'id',
  app: 'app',
  worker: 'worker',
  port: 3000,
  hosts: ['example.com', 'www.example.com'],
  certResolver: 'letsencrypt',
  tlsOptions: 'origin-check@file',
  middlewares: ['only-proxy@file']
}

const liveStack = `version: '3.8'
services:
  app:
    image: ghcr.io/watt-mind/coach:latest
    environment:
      SECRET: 'p@ss$$word: "x"'
      SENTRY_DSN: \${SENTRY_DSN}
    networks: [dokploy-network]
    deploy:
      labels: ["traefik.enable=true"]
      placement:
        constraints: [node.role == manager]
  worker: # keeps running
    image: ghcr.io/watt-mind/coach:latest
    command: ["npx", "tsx", "cli/worker/index.ts", "start"]
  cache:
    image: dragonfly
networks:
  dokploy-network:
    external: true
`

describe('the conversion', () => {
  const { composeFile, settings } = prepareStack(liveStack, 'stack', config)
  const before = parse(liveStack)
  const after = parse(composeFile)

  it('leaves everything that would restart a running container as it is', () => {
    const { deploy: _before, ...appBefore } = before.services.app
    const { deploy: _after, ...appAfter } = after.services.app
    expect(appAfter).toEqual(appBefore)
    expect(after.services.cache).toEqual(before.services.cache)
    expect(after.services.worker.image).toBe('ghcr.io/watt-mind/coach:${WORKER_TAG}')
    expect(settings).toMatchObject({ WORKER_TAG: 'latest', ACTIVE_COLOR: 'legacy' })
    expect(composeFile).toContain('# keeps running')
  })

  it('gives both copies the settings of the app, from one list', () => {
    for (const color of ['blue', 'green']) {
      const copy = after.services[`app-${color}`]
      expect(copy.environment).toEqual({
        ...before.services.app.environment,
        RELEASE_SERVICE: '{{.Service.Name}}'
      })
      expect(copy.deploy.placement).toEqual(before.services.app.deploy.placement)
      expect(copy.deploy.replicas).toBe(`\${${color.toUpperCase()}_REPLICAS}`)
    }
    expect(composeFile.match(/SECRET:/g)).toHaveLength(2)
  })

  it('protects every route to a host in the same way', () => {
    for (const copy of ['legacy', 'blue', 'green'] as const) {
      const labels = traefikLabels('stack', copy, config)
      const secure = labels.filter((label) => label.endsWith('.entrypoints=websecure'))
      expect(secure).toHaveLength(copy === 'legacy' ? 2 : 3)
      for (const label of secure) {
        const route = label.replace('.entrypoints=websecure', '')
        expect(labels).toContain(`${route}.tls.options=origin-check@file`)
        expect(labels).toContain(`${route}.middlewares=only-proxy@file`)
      }
    }
  })

  it('is not done twice, and removes only the old service at the end', () => {
    expect(() => prepareStack(composeFile, 'stack', config)).toThrow('already converted')
    const { app: _app, ...others } = after.services
    expect(parse(finishStack(composeFile, config)).services).toEqual(others)
    expect(() => finishStack(liveStack, config)).toThrow('not converted')
  })

  it('keeps the app reachable when Dokploy had added the network for a domain', () => {
    const bare = liveStack
      .replace('    networks: [dokploy-network]\n', '')
      .replace(/networks:\n {2}dokploy-network:\n {4}external: true\n/, '')
    const stack = parse(prepareStack(bare, 'stack', config).composeFile)
    for (const name of ['app', 'app-blue', 'app-green']) {
      expect(stack.services[name].networks).toEqual(['dokploy-network'])
    }
    expect(stack.networks['dokploy-network']).toEqual({ external: true })
  })

  it('lets the runner follow the visitors of a private site, without opening it', () => {
    const closed = { ...config, checkMiddlewares: [] }
    for (const [copy, priority] of [
      ['legacy', '150'],
      ['blue', '1${BLUE_PRIORITY}']
    ] as const) {
      const labels = traefikLabels('stack', copy, closed)
      const id = `traefik.http.routers.stack-${copy}`
      expect(labels).toContain(`${id}-visitor.priority=${priority}`)
      expect(labels).toContain(
        `${id}-visitor.rule=Host(\`example.com\`) && Header(\`X-Release-Check\`, \`visitor\`) && (Path(\`/api/health\`) || Path(\`/login\`))`
      )
      expect(labels).toContain(`${id}-0.middlewares=only-proxy@file`)
      expect(labels.some((label) => label.startsWith(`${id}-visitor.middlewares`))).toBe(false)
    }
    expect(traefikLabels('stack', 'blue', config).join()).not.toContain('-visitor.')
  })

  it('does not quote the stack file in an error', () => {
    expect(() => prepareStack('a: "SECRET\nb: [', 'stack', config)).toThrow(/^The stack file/)
  })
})
