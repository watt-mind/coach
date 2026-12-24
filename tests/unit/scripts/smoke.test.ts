import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeSettings } from '../../../scripts/deploy/dokploy'
import { Release, UnconfirmedSwitch } from '../../../scripts/deploy/release'
import { assetsOf, checkSite } from '../../../scripts/deploy/smoke'
import type { Answer } from '../../../scripts/deploy/smoke'

const HOST = 'example.com'
const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)
const PAGE =
  '<link rel="stylesheet" href="/_nuxt/entry.css"><script type="module" src="/_nuxt/app.js"></script><div id="__nuxt">'

function visitorAnswer(path: string): Answer {
  if (path.startsWith('/_nuxt/')) {
    return {
      status: 200,
      body: '',
      contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript'
    }
  }
  if (path === '/api/auth/providers') {
    const callbackUrl = `https://${HOST}/api/auth/callback/google`
    return { status: 200, body: JSON.stringify({ google: { callbackUrl } }) }
  }
  if (path.startsWith('/api/')) return { status: 401, body: '' }
  return { status: 200, body: PAGE }
}

interface Faults {
  /** Versions from before the deep check. */
  silent?: string[]
  redis?: string
  storage?: string
  deadWorker?: string
  /** The questions that Cloudflare stops once the new version serves. */
  blocked?: (path: string) => boolean
  /** Changes what visitors get while this version serves. */
  visitor?: (path: string, commit: string) => Answer | undefined
}

/** `blue` serves the old version, and a release starts `green`. */
function site(faults: Faults = {}, host: string | undefined = HOST) {
  const env: Record<string, string> = {
    ACTIVE_COLOR: 'blue',
    BLUE_TAG: `sha-${OLD}`,
    GREEN_TAG: `sha-${NEW}`,
    BLUE_REPLICAS: '1',
    GREEN_REPLICAS: '0',
    WORKER_TAG: `sha-${OLD}`
  }
  const log: string[] = []
  const release = new Release(
    {
      read: async () => ({ env: writeSettings('', env), composeStatus: 'done' }) as any,
      apply: async (changes) => void Object.assign(env, changes)
    },
    async (path, color) => {
      vi.setSystemTime(Date.now() + 1)
      const copy = color ?? env.ACTIVE_COLOR!
      const commit = env[`${copy.toUpperCase()}_TAG`]!.replace('sha-', '')
      if (!color && commit === NEW && faults.blocked?.(path)) {
        return { status: 403, body: '<title>Just a moment', blocked: true }
      }
      if (path === '/login' && color) return { status: 200, body: PAGE }
      if (!path.startsWith('/api/health')) {
        return faults.visitor?.(path, commit) ?? visitorAnswer(path)
      }
      const worker = env.WORKER_TAG!.replace('sha-', '')
      const deep = path.includes('deep') && !faults.silent?.includes(commit)
      const checks = deep && {
        redis: { status: faults.redis ?? 'ok' },
        storage: { status: faults.storage ?? 'ok' },
        worker:
          faults.deadWorker === worker
            ? { status: 'missing', commit: null }
            : { status: 'ok', commit: worker }
      }
      return { status: 200, body: JSON.stringify({ status: 'ok', commit, release: copy, checks }) }
    },
    {
      pollMs: 0,
      startMs: 30,
      switchMs: 30,
      watchMs: 5,
      drainMs: 0,
      workerMs: 30,
      retryMs: 0
    },
    (line) => log.push(line),
    host
  )
  return { env, log, release }
}

const wentBack = { ACTIVE_COLOR: 'blue', GREEN_REPLICAS: '0', WORKER_TAG: `sha-${OLD}` }
const moved = { ACTIVE_COLOR: 'green', BLUE_REPLICAS: '0', WORKER_TAG: `sha-${NEW}` }

describe('the smoke test of a release', () => {
  // Every question takes one millisecond, so a slow machine can't use up the short limits.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('lets a good version through without a warning', async () => {
    const { env, log, release } = site()
    await release.release(NEW)
    expect(env).toMatchObject(moved)
    expect(log).toContain('The worker runs the new version.')
    expect(log).toContain('The public pages passed the smoke test.')
    expect(log.join()).not.toContain('::warning::')
  })

  it('never gives visitors a version that cannot use Redis', async () => {
    const { env, release } = site({ redis: 'failed' })
    await expect(release.release(NEW)).rejects.toThrow('Visitors were not affected')
    expect(env).toMatchObject(wentBack)
  })

  it('goes back when the worker does not start with the new version', async () => {
    const { env, release } = site({ deadWorker: NEW })
    await expect(release.release(NEW)).rejects.toThrow('Visitors get blue again')
    expect(env).toMatchObject(wentBack)
  })

  it('lets a release repair a dead worker', async () => {
    const { env, release } = site({ deadWorker: OLD })
    await release.release(NEW)
    expect(env).toMatchObject(moved)
  })

  it('only warns about file storage, and about services that are not set up', async () => {
    const { env, log, release } = site({ redis: 'not_configured', storage: 'failed' })
    await release.release(NEW)
    expect(env).toMatchObject(moved)
    expect(log).toContain('::warning::File storage does not work.')
  })

  it('goes back when a public page breaks', async () => {
    const { env, release } = site({
      visitor: (path, commit) =>
        path === '/pricing' && commit === NEW ? { status: 500, body: '' } : undefined
    })
    await expect(release.release(NEW)).rejects.toThrow('Visitors get blue again')
    expect(env).toMatchObject(wentBack)
  })

  it('does not blame the new version for what was wrong before', async () => {
    const { env, log, release } = site({
      visitor: (path) => (path === '/pricing' ? { status: 500, body: '' } : undefined)
    })
    await release.release(NEW)
    expect(env).toMatchObject(moved)
    expect(log.join()).toContain('It was wrong before this release too.')
  })

  it('does not take one bad answer before the release for a problem that was there', async () => {
    let asked = 0
    const { env, release } = site({
      visitor: (path, commit) => {
        if (path !== '/api/profile') return
        if (commit === NEW) return { status: 200, body: '{}' }
        return asked++ === 0 ? { status: 502, body: '' } : undefined
      }
    })
    await expect(release.release(NEW)).rejects.toThrow('Visitors get blue again')
    expect(env).toMatchObject(wentBack)
  })

  it('sees data that opens up on a page that was broken before', async () => {
    const { log, release } = site({
      visitor: (path, commit) =>
        path === '/api/profile' ? { status: commit === NEW ? 200 : 500, body: '' } : undefined
    })
    await expect(release.release(NEW)).rejects.toThrow('Visitors get blue again')
    expect(log.join()).toContain('/api/profile answers 200 without a sign-in.')
  })

  it('does not go back because Cloudflare stops the checks of the pages and the worker', async () => {
    const { env, log, release } = site({ blocked: (path) => path !== '/api/health' })
    await release.release(NEW)
    expect(env).toMatchObject(moved)
    expect(log).toContain('::warning::Cloudflare stopped the check of the worker.')
    expect(log.join()).toContain('Cloudflare stopped these checks: /, /login')
    expect(log.join()).not.toContain('passed the smoke test')
  })

  it('still sees a broken page when Cloudflare stops another check', async () => {
    const { release } = site({
      blocked: (path) => path === '/api/admin/users',
      visitor: (path, commit) =>
        path === '/pricing' && commit === NEW ? { status: 500, body: '' } : undefined
    })
    await expect(release.release(NEW)).rejects.toThrow('Visitors get blue again')
  })

  it('keeps both versions when Cloudflare hides whether visitors have moved', async () => {
    const { env, release } = site({ blocked: () => true })
    await expect(release.release(NEW)).rejects.toThrow('Both versions keep running')
    expect(env).toMatchObject({ ACTIVE_COLOR: 'green', BLUE_REPLICAS: '1', GREEN_REPLICAS: '1' })
  })

  it.each(['release', 'rollback'] as const)(
    'finishes a %s when Cloudflare stops every third question',
    async (action) => {
      let asked = 0
      const { env, release } = site({ blocked: () => ++asked % 3 === 0 })
      await release[action](NEW)
      expect(env).toMatchObject(moved)
    }
  )

  it('does not go back when Cloudflare lets the runner through too late', async () => {
    const start = Date.now()
    const { env, release } = site({ blocked: () => Date.now() - start < 28 })
    const error = await release.release(NEW).catch((error) => error)
    if (error) expect(error).toBeInstanceOf(UnconfirmedSwitch)
    expect(env.ACTIVE_COLOR).toBe('green')
  })

  it('goes back for a dead worker even if Cloudflare stops some questions', async () => {
    let asked = 0
    const { env, release } = site({
      deadWorker: NEW,
      blocked: (path) => path.includes('deep') && ++asked % 3 === 0
    })
    await expect(release.release(NEW)).rejects.toThrow('Visitors get blue again')
    expect(env).toMatchObject(wentBack)
  })

  it('asks nothing but the check routes when the site is private', async () => {
    const asked: string[] = []
    const { env, release } = site(
      { visitor: (path) => (asked.push(path), { status: 403, body: '' }) },
      ''
    )
    await release.release(NEW)
    expect(env).toMatchObject(moved)
    expect(asked).toEqual([])
  })
})

describe('the smoke test of a rollback', () => {
  it.each<[string, Faults]>([
    ['Redis fails', { redis: 'failed' }],
    ['the worker does not report', { deadWorker: NEW }],
    [
      'a page is broken',
      { visitor: (_, commit) => (commit === NEW ? { status: 500, body: '' } : undefined) }
    ],
    ['the version is from before these checks', { silent: [NEW] }]
  ])('does not stop it when %s', async (_name, faults) => {
    const { env, release } = site(faults)
    await release.rollback()
    expect(env).toMatchObject(moved)
  })
})

describe('the check of the public pages', () => {
  const problemsWith = async (path: string, answer: Answer) => {
    const { problems } = await checkSite(
      async (asked) => (asked === path ? answer : visitorAnswer(asked)),
      HOST
    )
    return [...problems.keys()]
  }

  it('finds missing scripts, open data and a sign-in that returns elsewhere', async () => {
    expect(await problemsWith('/none', { status: 500, body: '' })).toEqual([])
    expect(await problemsWith('/_nuxt/app.js', { status: 404, body: '' })).toEqual([
      'Scripts and styles'
    ])
    expect(
      await problemsWith('/_nuxt/app.js', { status: 200, body: '', contentType: 'text/html' })
    ).toEqual(['Scripts and styles'])
    expect(await problemsWith('/api/profile', { status: 200, body: '{}' })).toEqual([
      '/api/profile'
    ])
    const callbackUrl = 'http://localhost:3099/api/auth/callback/google'
    expect(
      await problemsWith('/api/auth/providers', {
        status: 200,
        body: JSON.stringify({ google: { callbackUrl } })
      })
    ).toEqual(['/api/auth/providers'])
  })

  it('reads the scripts and styles that a page starts with', () => {
    expect(assetsOf(PAGE + PAGE)).toEqual(['/_nuxt/entry.css', '/_nuxt/app.js'])
  })
})
