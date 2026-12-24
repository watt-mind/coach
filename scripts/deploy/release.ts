/**
 * Blue-green releases of the web app (docs/04-guides/deployment.md).
 *
 *   node scripts/deploy/release.ts release <commit>
 *   node scripts/deploy/release.ts rollback
 *   node scripts/deploy/release.ts status
 *
 * Runs on Node 24 without dependencies, so the release job needs no install.
 */
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { CHECK_HEADER, PRIORITY, parseConfig } from './config.ts'
import type { Active, Color, ReleaseConfig } from './config.ts'
import { Dokploy, readSettings, sleep } from './dokploy.ts'
import {
  DEEP_HEALTH,
  askHost,
  checkSitePatiently,
  dependencyProblems,
  parseDeepHealth
} from './smoke.ts'
import type { Answer, DeepHealth, SiteResult } from './smoke.ts'

/** Asks the site for a page: from one copy if a color is given, otherwise as a visitor. */
export type Ask = (path: string, color?: Color) => Promise<Answer>

export interface Timing {
  pollMs: number
  startMs: number
  switchMs: number
  watchMs: number
  drainMs: number
  /** The worker stops before its new version starts, so this includes both. */
  workerMs: number
  retryMs: number
}

const other = (color: Color): Color => (color === 'blue' ? 'green' : 'blue')
type Outcome = 'right' | 'wrong' | 'blocked'
const isColor = (value: string | undefined): value is Color => value === 'blue' || value === 'green'
const key = (color: Color, name: string) => `${color.toUpperCase()}_${name}`

export function settingsFor(active: Active, workerTag: string): Record<string, string> {
  const priority = (color: Color) => (active === color ? PRIORITY.active : PRIORITY.idle)
  return {
    ACTIVE_COLOR: active,
    BLUE_PRIORITY: priority('blue'),
    GREEN_PRIORITY: priority('green'),
    WORKER_TAG: workerTag
  }
}

/**
 * The images to protect from the clean-up. `branch` says if the branch tag may move too: not
 * until `finish`, because the old service and its worker run on that tag, and Swarm looks it up
 * again at every deployment. Moving it would restart them on the new version, with no way back.
 */
export function imagesToTag(settings: Record<string, string>) {
  const active = settings.ACTIVE_COLOR
  if (!isColor(active)) return { commit: '', previous: '', branch: false }
  return {
    commit: commitOf(settings[key(active, 'TAG')]) ?? '',
    previous: commitOf(settings[key(other(active), 'TAG')]) ?? '',
    branch: !settings.LEGACY_TAG
  }
}

export function writeOutputs(settings: Record<string, string>) {
  if (!process.env.GITHUB_OUTPUT) return
  const lines = Object.entries(imagesToTag(settings)).map(([name, value]) => `${name}=${value}\n`)
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''))
}

/** The tag is `sha-<commit>`, or a branch name for the version from before the conversion. */
const commitOf = (tag: string | undefined) => tag?.match(/^sha-([0-9a-f]{40})$/)?.[1]

function parseHealth(answer: Answer) {
  try {
    const { status, commit, release } = JSON.parse(answer.body)
    return { ok: answer.status === 200 && status === 'ok', commit, release }
  } catch {
    return { ok: false, commit: undefined, release: undefined }
  }
}

/** Visitors were moved, but nothing could confirm it. */
export class UnconfirmedSwitch extends Error {}

export class Release {
  private readonly dokploy: Pick<Dokploy, 'read' | 'apply'>
  private readonly ask: Ask
  private readonly timing: Timing
  private readonly log: (line: string) => void
  /** Set if the runner may open the whole site, and not only the check routes. */
  private readonly publicHost: string | undefined

  constructor(
    dokploy: Pick<Dokploy, 'read' | 'apply'>,
    ask: Ask,
    timing: Timing,
    log: (line: string) => void = console.log,
    publicHost?: string
  ) {
    this.dokploy = dokploy
    this.ask = ask
    this.timing = timing
    this.log = log
    this.publicHost = publicHost
  }

  private async state() {
    const stack = await this.dokploy.read()
    const settings = readSettings(stack.env)
    const active = settings.ACTIVE_COLOR
    if (!isColor(active) && active !== 'legacy') {
      throw new Error(
        'The stack is not converted to blue-green yet: run the "prepare" action first.'
      )
    }
    if (stack.composeStatus === 'running') {
      throw new Error('Another deployment is running in Dokploy. Try again when it has finished.')
    }
    return { settings, active: active as Active }
  }

  async status() {
    const { settings, active } = await this.state()
    this.log(`Active: ${active}`)
    for (const color of ['blue', 'green'] as const) {
      this.log(
        `  ${color}: ${settings[key(color, 'TAG')]}, copies: ${settings[key(color, 'REPLICAS')]}`
      )
    }
    this.log(`  worker: ${settings.WORKER_TAG}`)

    const health = await this.deepHealth()
    if (health) for (const problem of dependencyProblems(health)) this.warn(problem)
    else this.log('This version does not tell about Redis, file storage and the worker.')
    if (!this.publicHost) return
    const site = await checkSitePatiently(this.ask, this.publicHost, this.timing.retryMs)
    this.warnBlocked(site)
    for (const problem of site.problems.values()) this.warn(problem)
    if (!site.problems.size && !site.blocked.size) this.log('The site passed the smoke test.')
  }

  async release(commit: string) {
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Not a full commit id: ${commit}`)
    const { settings, active } = await this.state()
    const target = isColor(active) ? other(active) : 'blue'
    return this.moveTo(target, `sha-${commit}`, active, settings, true)
  }

  async rollback() {
    const { settings, active } = await this.state()
    if (!isColor(active)) throw new Error('There is no release to roll back.')
    const target = other(active)
    const tag = settings[key(target, 'TAG')]
    if (commitOf(tag)) return this.moveTo(target, tag!, active, settings, false)

    if (!settings.LEGACY_TAG) throw new Error('There is no previous version.')
    this.log('Going back to the version from before the conversion.')
    await this.dokploy.apply(settingsFor('legacy', settings.LEGACY_TAG), 'Rollback to legacy')
    const back = await this.until(
      (health) => health.ok && !isColor(health.release),
      this.timing.switchMs
    )
    if (back === 'blocked') {
      throw new Error(
        'ATTENTION: visitors were moved to the version from before the conversion, but Cloudflare stopped the check of that. Look at the site.'
      )
    }
    if (back !== 'right') {
      throw new Error('ATTENTION: the version from before the conversion does not answer.')
    }
    await this.stop(active)
  }

  /**
   * Only a `strict` move is undone when the smoke test fails. A rollback is the way out of a
   * problem, so there it only warns.
   */
  private async moveTo(
    target: Color,
    tag: string,
    active: Active,
    settings: Record<string, string>,
    strict: boolean
  ) {
    const commit = commitOf(tag)!
    // What visitors see now. The new version is not to blame for a problem that is here already.
    const before = this.publicHost
      ? await checkSitePatiently(this.ask, this.publicHost, this.timing.retryMs)
      : undefined
    // A rollback can find the previous copy running, after an unconfirmed switch. A failed check
    // is no reason to stop it then: it may well be healthy.
    const keep = !strict && settings[key(target, 'REPLICAS')] === '1'
    // After a failure the copy gets its old version back, so a rollback never picks the broken one.
    const giveUp = async () => {
      if (keep) return this.log(`${target} keeps running, as before the rollback.`)
      await this.stop(target, { [key(target, 'TAG')]: settings[key(target, 'TAG')]! })
    }
    this.log(`Visitors get ${active}. Starting ${commit} as ${target}.`)
    try {
      await this.dokploy.apply(
        {
          [key(target, 'TAG')]: tag,
          [key(target, 'REPLICAS')]: '1',
          [key(target, 'PRIORITY')]: PRIORITY.idle
        },
        `Start ${target} ${commit.slice(0, 7)}`
      )
      await this.checkCopy(target, commit, strict)
    } catch (error) {
      await giveUp()
      throw new Error(`${message(error)} Visitors were not affected: they still get ${active}.`, {
        cause: error
      })
    }

    this.log(`${target} passed its checks. Moving visitors and the worker to it.`)
    const serves = (health: ReturnType<typeof parseHealth>) =>
      health.ok && health.commit === commit && health.release === target
    let switched: Outcome
    try {
      await this.dokploy.apply(
        settingsFor(target, tag),
        `Switch to ${target} ${commit.slice(0, 7)}`
      )
      switched = await this.until(serves, this.timing.switchMs, undefined, true)
      if (switched === 'wrong') throw new Error(`Visitors did not get ${target}.`)
      if (switched === 'right') {
        await this.watch()
        await this.checkWorker(commit, strict)
        if (before) await this.checkVisitors(before, strict)
      }
    } catch (error) {
      this.log(`${message(error)} Going back to ${active}.`)
      await this.dokploy.apply(settingsFor(active, settings.WORKER_TAG!), `Back to ${active}`)
      const back = await this.until(
        (health) =>
          health.ok && (isColor(active) ? health.release === active : !isColor(health.release)),
        this.timing.switchMs
      )
      if (back === 'blocked') {
        throw new Error(
          `ATTENTION: the release of ${commit} failed and visitors were moved back to ${active}, but Cloudflare stopped the check of that. Look at the site. Don't run "rollback" now: it leads to the failed version.`,
          { cause: error }
        )
      }
      if (back !== 'right')
        throw new Error(`ATTENTION: visitors could not be moved back to ${active}.`, {
          cause: error
        })
      await giveUp()
      throw new Error(`The release of ${commit} failed. Visitors get ${active} again.`, {
        cause: error
      })
    }

    if (switched === 'blocked') {
      // Nothing says that the new version is bad, or that visitors have left the previous one.
      throw new UnconfirmedSwitch(
        `ATTENTION: Cloudflare stopped the checks after the switch to ${target}, so it is not confirmed. Both versions keep running. Look at the site, and run the action "rollback" if it does not work.`
      )
    }
    this.log(`Visitors get ${target} (${commit}).`)
    if (isColor(active)) {
      await sleep(this.timing.drainMs)
      await this.stop(active)
    }
  }

  /** An idle copy uses about 1 GB of memory, so it does not keep running. A rollback starts it again. */
  private async stop(color: Color, changes: Record<string, string> = {}) {
    this.log(`Stopping ${color}.`)
    try {
      await this.dokploy.apply({ ...changes, [key(color, 'REPLICAS')]: '0' }, `Stop ${color}`)
    } catch (error) {
      this.log(`${color} could not be stopped. It gets no visitors. ${message(error)}`)
    }
  }

  private async checkCopy(color: Color, commit: string, strict: boolean) {
    const ready = await this.until(
      (health) => health.ok && health.commit === commit && health.release === color,
      this.timing.startMs,
      color
    )
    if (ready === 'blocked') throw new Error(`Cloudflare stopped the checks of ${color}.`)
    if (ready !== 'right') throw new Error(`${color} did not become healthy with commit ${commit}.`)
    let page = await this.ask('/login', color)
    for (let retry = 1; retry <= 5 && page.blocked; retry++) {
      await sleep(this.timing.retryMs)
      page = await this.ask('/login', color)
    }
    if (page.blocked) throw new Error(`Cloudflare stopped the check of the login page of ${color}.`)
    if (page.status !== 200 || !page.body.includes('__nuxt')) {
      throw new Error(`The login page of ${color} does not work (HTTP ${page.status}).`)
    }

    let health = await this.deepHealth(color)
    for (let retry = 1; retry <= 5 && (!health || health.redis === 'failed'); retry++) {
      await sleep(this.timing.retryMs)
      health = await this.deepHealth(color)
    }
    if (!health) return this.warn(`${color} can't tell about Redis, file storage and the worker.`)
    if (health.redis === 'failed' && strict) throw new Error(`${color} can't use Redis.`)
    // The worker is still the previous one here, and this release may be what repairs it.
    for (const problem of dependencyProblems(health)) this.warn(problem)
  }

  private async deepHealth(color?: Color): Promise<DeepHealth | null> {
    const answer = await this.ask(DEEP_HEALTH, color).catch(() => null)
    return answer && parseDeepHealth(answer)
  }

  private async checkWorker(commit: string, strict: boolean) {
    const deadline = Date.now() + this.timing.workerMs
    let blocked = false
    let lastSeen = 0
    while (Date.now() < deadline) {
      const answer = await this.ask(DEEP_HEALTH).catch(() => null)
      if (answer?.blocked) blocked = true
      const health = answer && parseDeepHealth(answer)
      if (health) lastSeen = Date.now()
      if (health?.worker.commit === commit) return this.log('The worker runs the new version.')
      // Without Redis there are no background jobs. A version from before this check never tells.
      if (health?.redis === 'not_configured') return
      if (answer && !health && parseHealth(answer).ok) return
      await sleep(this.timing.pollMs)
    }
    // Early answers only show that the worker had not changed yet.
    const seenLate = lastSeen > deadline - this.timing.workerMs / 5
    if (blocked && !seenLate) return this.warn('Cloudflare stopped the check of the worker.')
    this.fail(`The worker did not report that it runs ${commit}.`, strict)
  }

  private async checkVisitors(before: SiteResult, strict: boolean) {
    const now = await checkSitePatiently(
      this.ask,
      this.publicHost!,
      this.timing.retryMs,
      before.problems
    )
    this.warnBlocked(now)
    const added: string[] = []
    for (const [name, problem] of now.problems) {
      if (before.problems.get(name) === problem)
        this.warn(`${problem} It was wrong before this release too.`)
      else added.push(problem)
    }
    if (added.length) this.fail(added.join(' '), strict)
    else if (!now.problems.size && !now.blocked.size) {
      this.log('The public pages passed the smoke test.')
    }
  }

  private warnBlocked({ blocked }: SiteResult) {
    if (blocked.size) this.warn(`Cloudflare stopped these checks: ${[...blocked].join(', ')}.`)
  }

  private fail(problem: string, strict: boolean) {
    if (strict) throw new Error(problem)
    this.warn(problem)
  }

  private warn(problem: string) {
    this.log(`::warning::${problem}`)
  }

  /**
   * Right once three answers in a row are. With `failFast`, wrong once three in a row
   * fail: right after the switch the old version still answers, but an error is final.
   * Blocked when Cloudflare kept it from finding out: it stopped questions, and the last fifth
   * of the time did not bring three bad answers in a row. One can be a hiccup.
   */
  private async until(
    right: (health: ReturnType<typeof parseHealth>) => boolean,
    timeoutMs: number,
    color?: Color,
    failFast = false
  ): Promise<Outcome> {
    const deadline = Date.now() + timeoutMs
    const lateFrom = deadline - timeoutMs / 5
    let inARow = 0
    let failed = 0
    let lateBad = 0
    let blocked = false
    while (Date.now() < deadline) {
      const answer = await this.ask('/api/health', color).catch(() => null)
      if (answer?.blocked) {
        blocked = true
        await sleep(this.timing.pollMs)
        continue
      }
      const health = answer && parseHealth(answer)
      const isRight = Boolean(health && right(health))
      inARow = isRight ? inARow + 1 : 0
      // A timeout is no answer: after a long block it says nothing about the site.
      if (answer) lateBad = !isRight && Date.now() >= lateFrom ? lateBad + 1 : 0
      failed = health?.ok ? 0 : failed + 1
      if (inARow === 3) return 'right'
      if (failFast && failed === 3) return 'wrong'
      await sleep(this.timing.pollMs)
    }
    return blocked && lateBad < 3 ? 'blocked' : 'wrong'
  }

  /** One slow answer is no reason to go back, three in a row are. */
  private async watch() {
    const deadline = Date.now() + this.timing.watchMs
    let failed = 0
    while (Date.now() < deadline) {
      const answer = await this.ask('/api/health').catch(() => null)
      if (!answer?.blocked) failed = answer && parseHealth(answer).ok ? 0 : failed + 1
      if (failed === 3) throw new Error('The site stopped answering after the switch.')
      await sleep(this.timing.pollMs)
    }
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function askSite(config: ReleaseConfig): Ask {
  const host = config.hosts[0]!
  const asVisitor = config.checkMiddlewares ? 'visitor' : undefined
  return (path, color) => {
    const check = color ?? asVisitor
    return askHost(host, path, {
      connectTo: config.connectTo,
      headers: check ? { [CHECK_HEADER]: check } : {}
    })
  }
}

async function main() {
  const config = parseConfig(process.env.RELEASE_CONFIG)
  const apiKey = process.env.DOKPLOY_API_KEY
  if (!apiKey) throw new Error('DOKPLOY_API_KEY is not set for this GitHub environment.')

  const dokploy = new Dokploy({ url: config.dokployUrl, apiKey, composeId: config.composeId })
  const release = new Release(
    dokploy,
    askSite(config),
    {
      pollMs: 2_000,
      startMs: 10 * 60_000,
      switchMs: 2 * 60_000,
      watchMs: 30_000,
      drainMs: (config.drainSeconds ?? 60) * 1_000,
      workerMs: 5 * 60_000,
      retryMs: 5_000
    },
    console.log,
    config.checkMiddlewares ? undefined : config.hosts[0]
  )

  const [action, commit] = process.argv.slice(2)
  if (action === 'status') return release.status()
  if (action !== 'release' && action !== 'rollback') {
    throw new Error('Use: release <commit>, rollback or status.')
  }
  try {
    if (action === 'release') await release.release(commit ?? '')
    else await release.rollback()
  } catch (error) {
    // The new version probably serves, so its image needs the tag that keeps it.
    if (error instanceof UnconfirmedSwitch) await reportImages(dokploy)
    throw error
  }
  await reportImages(dokploy)
}

/** Visitors have moved: a problem with this last question must not report the release as failed. */
async function reportImages(dokploy: Dokploy) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const stack = await dokploy.read().catch(() => null)
    if (stack) return writeOutputs(readSettings(stack.env))
    await sleep(3_000)
  }
  console.log('::warning::Dokploy did not answer, so the images were not tagged.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${message(error)}`)
    process.exitCode = 1
  })
}
