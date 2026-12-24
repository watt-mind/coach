/** The part of Dokploy's API that a release needs. Never print an answer: it holds the app's secrets. */
export interface Stack {
  appName: string
  composeStatus: string
  composeFile: string
  env: string | null
  deployments?: { deploymentId: string; status: string }[]
  domains?: { domainId: string; host: string }[]
}

export interface DokployOptions {
  url: string
  apiKey: string
  composeId: string
  pollMs?: number
  timeoutMs?: number
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function readSettings(env: string | null): Record<string, string> {
  return Object.fromEntries(
    (env ?? '')
      .split('\n')
      .filter((line) => line.includes('=') && !line.startsWith('#'))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)])
  )
}

/** Replaces these settings and leaves every other line as it is. */
export function writeSettings(env: string | null, changes: Record<string, string>): string {
  const kept = (env ?? '')
    .split('\n')
    .filter((line) => !(line.split('=', 1)[0]!.trim() in changes))
    .join('\n')
    .trimEnd()
  const added = Object.entries(changes).map(([name, value]) => `${name}=${value}`)
  return [...(kept ? [kept] : []), ...added].join('\n') + '\n'
}

export class Dokploy {
  private readonly options: DokployOptions

  constructor(options: DokployOptions) {
    this.options = options
  }

  private async call(path: string, body?: unknown): Promise<any> {
    const response = await fetch(`${this.options.url}/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-api-key': this.options.apiKey, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000)
    })
    const endpoint = path.split('?')[0]
    if (response.status === 401) {
      throw new Error(
        `Dokploy refused the API key (401 to ${endpoint}). It is wrong, or it has a rate limit and that is used up.`
      )
    }
    if (!response.ok) throw new Error(`Dokploy answered ${response.status} to ${endpoint}`)
    const text = await response.text()
    return text ? JSON.parse(text) : null
  }

  read(): Promise<Stack> {
    return this.call(`compose.one?composeId=${encodeURIComponent(this.options.composeId)}`)
  }

  update(changes: { env?: string; composeFile?: string }) {
    return this.call('compose.update', { composeId: this.options.composeId, ...changes })
  }

  deleteDomain(domainId: string) {
    return this.call('domain.delete', { domainId })
  }

  /** Changes settings and waits until Dokploy has applied them to the stack. */
  async apply(changes: Record<string, string>, title: string): Promise<void> {
    const before = await this.read()
    await this.update({ env: writeSettings(before.env, changes) })
    await this.deploy(before, title)
  }

  async deploy(before: Stack, title: string): Promise<void> {
    const known = new Set((before.deployments ?? []).map((item) => item.deploymentId))
    await this.call('compose.deploy', { composeId: this.options.composeId, title })

    const deadline = Date.now() + (this.options.timeoutMs ?? 10 * 60_000)
    while (Date.now() < deadline) {
      await sleep(this.options.pollMs ?? 3_000)
      const stack = await this.read().catch(() => null)
      const started = stack?.deployments?.find((item) => !known.has(item.deploymentId))
      if (started?.status === 'done') return
      if (started && started.status !== 'running') {
        throw new Error(
          `Dokploy could not deploy the stack (${started.status}). The log is in Dokploy.`
        )
      }
    }
    throw new Error('Dokploy did not finish the deployment in time.')
  }
}
