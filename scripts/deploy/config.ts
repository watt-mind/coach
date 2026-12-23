export type Color = 'blue' | 'green'
/** `legacy` is the single service from before the conversion. It serves until the first release. */
export type Active = Color | 'legacy'

export interface ReleaseConfig {
  dokployUrl: string
  composeId: string
  /** Service names in the stack file. */
  app: string
  worker: string
  port: number
  /** Public host names. The first one is used for the checks. */
  hosts: string[]
  certResolver: string
  tlsOptions?: string
  middlewares: string[]
  /**
   * Middlewares of the check routes, for a site that the runner may not open as a visitor.
   * If set, each copy also gets a check route that follows the visitors at a switch.
   */
  checkMiddlewares?: string[]
  /** Address to connect to when the public name does not resolve for the runner. */
  connectTo?: string
  /** How long the previous version may finish its requests before it is stopped. */
  drainSeconds?: number
}

export const CHECK_HEADER = 'X-Release-Check'
export const CHECK_PATHS = ['/api/health', '/login']
export const PRIORITY = { active: '100', legacy: '50', idle: '10', check: '1000' }

export function parseConfig(json: string | undefined): ReleaseConfig {
  if (!json) throw new Error('RELEASE_CONFIG is not set. See docs/04-guides/deployment.md.')
  const config = { port: 3000, middlewares: [], ...JSON.parse(json) }
  for (const name of ['dokployUrl', 'composeId', 'app', 'worker', 'certResolver']) {
    if (typeof config[name] !== 'string' || !config[name]) {
      throw new Error(`RELEASE_CONFIG has no "${name}".`)
    }
  }
  if (!Array.isArray(config.hosts) || !config.hosts.length) {
    throw new Error('RELEASE_CONFIG has no "hosts".')
  }
  return config
}
