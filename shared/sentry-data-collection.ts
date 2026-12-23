import type { NodeOptions } from '@sentry/node'

/**
 * What Sentry may attach to events. Since v11 Sentry collects user info,
 * cookies, request bodies, query data, job payloads and AI prompts by default,
 * and `sendDefaultPii: false` no longer exists, so every `Sentry.init` here has
 * to pass this. The denied names carry IP addresses and user names.
 */
const DENY = { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] }

export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: DENY, response: DENY },
  httpBodies: [],
  urlQueryParams: DENY,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false
} satisfies NonNullable<NodeOptions['dataCollection']>
