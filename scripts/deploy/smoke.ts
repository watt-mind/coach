/**
 * Smoke test of the running site (docs/04-guides/deployment.md). It only reads, without an account.
 *
 *   node scripts/deploy/smoke.ts https://testing.coachwatts.com
 *   node scripts/deploy/smoke.ts --local
 *
 * With --local it runs inside the container and asks the app there: a release does that before
 * visitors get the new version (vm/deploy.sh). Runs on Node 24 without dependencies.
 */
import http from 'node:http'
import https from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

export interface Answer {
  status: number
  body: string
  contentType?: string
  /** Cloudflare stopped the question, so this says nothing about the site. */
  blocked?: boolean
}
export type AskPage = (path: string) => Promise<Answer>

type State = 'ok' | 'failed' | 'not_configured'
export interface DeepHealth {
  redis: State
  storage: State
  worker: { status: 'ok' | 'missing' | 'unknown'; commit: string | null }
}

export const DEEP_HEALTH = '/api/health?deep=1'

/** Null for a version from before these checks, or an answer that is no health page. */
export function parseDeepHealth(answer: Answer): DeepHealth | null {
  try {
    const { redis, storage, worker } = JSON.parse(answer.body).checks
    if (!redis || !storage || !worker) return null
    return { redis: redis.status, storage: storage.status, worker }
  } catch {
    return null
  }
}

/** What is wrong with the services behind the app, in words that are safe in a public log. */
export function dependencyProblems(health: DeepHealth): string[] {
  const words = { failed: 'does not work', not_configured: 'is not configured' }
  return [
    ...(health.redis === 'ok' ? [] : [`Redis ${words[health.redis]}.`]),
    ...(health.storage === 'ok' ? [] : [`File storage ${words[health.storage]}.`]),
    ...(health.worker.status === 'missing' ? ['The background worker does not report.'] : [])
  ]
}

export interface SiteResult {
  /** By check, so that two runs can be compared. */
  problems: Map<string, string>
  /** Checks that Cloudflare stopped. */
  blocked: Set<string>
}

const PAGES = ['/', '/login', '/pricing', '/documentation/athletes/getting-started']
const PRIVATE = ['/api/profile', '/api/workouts', '/api/wellness', '/api/admin/users']

/** What a visitor without an account gets. */
export async function checkSite(ask: AskPage, host: string): Promise<SiteResult> {
  const problems = new Map<string, string>()
  const blocked = new Set<string>()

  const check = async (name: string, path: string, wrong: (answer: Answer) => string | false) => {
    const answer = await ask(path).catch(() => null)
    if (answer?.blocked) {
      blocked.add(name)
      return ''
    }
    const problem = answer ? wrong(answer) : 'does not answer'
    if (problem) problems.set(name, `${name} ${problem}.`)
    return answer?.body ?? ''
  }

  const pages = await Promise.all(
    PAGES.map((path) =>
      check(path, path, ({ status, body }) => {
        if (status !== 200) return `answers ${status}`
        return !body.includes('__nuxt') && 'is not a page of the app'
      })
    )
  )
  await Promise.all([
    ...assetsOf(pages.join('')).map((path) =>
      // Names change with every version, so these count as one check.
      check('Scripts and styles', path, ({ status, contentType }) => {
        if (status !== 200) return `answer ${status}`
        return !/javascript|css/.test(contentType ?? '') && 'have the wrong type'
      })
    ),
    check('/api/auth/providers', '/api/auth/providers', ({ status, body }) => {
      if (status !== 200) return `answers ${status}`
      return !signInReturnsTo(body, host) && `has no Google sign-in that returns to ${host}`
    }),
    ...PRIVATE.map((path) =>
      check(path, path, ({ status }) => {
        return status !== 401 && status !== 403 && `answers ${status} without a sign-in`
      })
    )
  ])
  return { problems, blocked }
}

/** The files a page starts with. The chunks it loads later come from the same folder. */
export function assetsOf(html: string): string[] {
  const starts = html.match(/<script[^>]+src="\/_nuxt\/[^"]+"|<link[^>]+rel="stylesheet"[^>]*>/g)
  const paths = (starts ?? []).map((tag) => tag.match(/(?:src|href)="(\/_nuxt\/[^"]+)"/)?.[1])
  return [...new Set(paths.filter((path) => path !== undefined))]
}

function signInReturnsTo(body: string, host: string): boolean {
  try {
    return JSON.parse(body).google.callbackUrl.startsWith(`https://${host}/`)
  } catch {
    return false
  }
}

/**
 * Repeats the checks while something is wrong, because one bad answer can be a hiccup, and
 * reports only what is wrong every time.
 */
export async function checkSitePatiently(
  ask: AskPage,
  host: string,
  retryMs: number
): Promise<SiteResult> {
  let result = await checkSite(ask, host)
  for (let retry = 1; retry <= 2; retry++) {
    if (!result.problems.size) break
    await sleep(retryMs)
    const next = await checkSite(ask, host)
    const again = [...next.problems].filter(([name]) => result.problems.has(name))
    result = { problems: new Map(again), blocked: next.blocked }
  }
  return result
}

/** A challenge, a rate limit, or the block page of the firewall. */
function isBlocked(status: number, mitigated: unknown, body: string): boolean {
  return (
    mitigated === 'challenge' ||
    status === 429 ||
    (status === 403 && body.includes('cf-error-details'))
  )
}

/**
 * Asks the site over a new connection each time: a kept one could hide a problem. With `local`,
 * asks the app in this container what it would answer the proxy.
 */
function askHost(host: string, path: string, local = false): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const headers = { host, 'user-agent': 'coach-watts-release-check' }
    const options = { path, agent: false, timeout: 10_000 }
    const request = (local ? http : https).get(
      local
        ? {
            ...options,
            host: '127.0.0.1',
            port: process.env.PORT || 3000,
            headers: { ...headers, 'x-forwarded-proto': 'https' }
          }
        : { ...options, host, servername: host, headers },
      (response) => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => (body += chunk))
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            body,
            contentType: response.headers['content-type'],
            blocked: isBlocked(response.statusCode ?? 0, response.headers['cf-mitigated'], body)
          })
        )
        response.on('error', reject)
      }
    )
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', reject)
  })
}

async function main() {
  const local = process.argv[2] === '--local'
  const site = local ? process.env.NUXT_PUBLIC_SITE_URL : process.argv[2]
  const host = new URL(site ?? '').host
  const ask: AskPage = (path) => askHost(host, path, local)

  // Before a release the worker is still the previous one, storage never stops a release, and
  // the script that starts this has checked Redis.
  const health = local ? null : parseDeepHealth(await ask(DEEP_HEALTH))
  const problems = health ? dependencyProblems(health) : []
  if (!local && !health) {
    problems.push('The health page does not tell about Redis, file storage and the worker.')
  }
  const result = await checkSitePatiently(ask, host, 5_000)
  if (result.blocked.size) {
    problems.push(`Cloudflare stopped these checks: ${[...result.blocked].join(', ')}.`)
  }
  problems.push(...result.problems.values())

  for (const problem of problems) console.log(`✗ ${problem}`)
  if (problems.length) process.exitCode = 1
  else console.log(`✓ ${host} works.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
