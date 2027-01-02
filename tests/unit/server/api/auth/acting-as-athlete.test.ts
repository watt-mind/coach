import { globSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { impersonationCookies } from '../../../mocks/impersonation-cookies'
import { getServerSession as getBaseSession } from '#auth'

// The real session and auth-guard utilities run here, so acting as an athlete is resolved the
// same way as in production. Any other database access is recorded in `touched`.
const { touched, checkRelationship } = vi.hoisted(() => ({
  touched: [] as string[],
  checkRelationship: vi.fn()
}))

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => (globalThis as any).useRuntimeConfig()
}))
vi.mock('../../../../../server/utils/db', () => {
  const record = (name: string) => {
    touched.push(name)
    throw new Error(`database: ${name}`)
  }
  const user = {
    findUnique: async ({ where }: any) => ({
      id: where.id,
      email: `${where.id}@example.com`,
      deactivatedAt: null
    })
  }
  const model = (name: string) =>
    new Proxy(name === 'user' ? user : {}, {
      get: (target: any, method: string) =>
        target[method] ?? (async () => record(`${name}.${method}`))
    })
  const prisma = new Proxy(
    {},
    {
      get: (_target, name: string) =>
        name.startsWith('$') ? async () => record(name) : model(name)
    }
  )
  vi.stubGlobal('prisma', prisma)
  return { prisma }
})
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: new Proxy(
    { checkRelationship },
    {
      get: (target: any, method: string) =>
        target[method] ??
        (async () => {
          touched.push(`coaching.${method}`)
          throw new Error(`coaching: ${method}`)
        })
    }
  )
}))
vi.mock('../../../../../server/utils/auth-api-key', () => ({
  validateApiKey: vi.fn().mockResolvedValue(null)
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: async () => touched.push('dispatchTask')
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async () => ({}))
vi.stubGlobal('readValidatedBody', async () => ({}))
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('getRouterParam', () => 'some-id')
vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://app.example.com' } }))
vi.stubGlobal('fetch', async () => {
  throw new Error('network')
})
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.message ?? err.statusMessage), { statusCode: err.statusCode })
)

const API = 'server/api/'
const PROVIDER_ROUTES = globSync(
  'server/api/integrations/*/{authorize.get,callback.get,disconnect.delete,connect.post,link.post}.ts'
).map((file) => file.slice(API.length))

const ACCOUNT_ROUTES = [
  'profile/export.get.ts',
  'profile/index.delete.ts',
  'profile/synced-activities.delete.ts',
  'profile/nutrition.delete.ts',
  'profile/wellness.delete.ts',
  'profile/ai-analysis.delete.ts',
  'profile/athlete-profiles.delete.ts',
  'profile/email-preferences.put.ts',
  'profile/public.patch.ts',
  'profile/public/coach.get.ts',
  'profile/public/coach.patch.ts',
  'profile/public/athlete.get.ts',
  'profile/public/athlete.patch.ts',
  'profile/public/coach/start.get.ts',
  'profile/public/coach/start.patch.ts',
  'profile/public/coach/join.get.ts',
  'profile/public/coach/join.patch.ts',
  'public/coaches/[slug]/start/request.post.ts',
  'plans/workouts/future.delete.ts',
  'plans/workouts/past.delete.ts',
  'plans/workouts/orphaned.delete.ts',
  'user/consent.post.ts',
  'user/developer-account.post.ts',
  'user/ai-consent.put.ts',
  'mobile/devices/preferences.put.ts',
  'partners/[slug]/redeem.post.ts',
  'system-messages/share-reward/claim.post.ts',
  'settings/api-keys/index.get.ts',
  'settings/api-keys/index.post.ts',
  'settings/api-keys/[id].delete.ts',
  'developer/apps/index.get.ts',
  'developer/apps/index.post.ts',
  'developer/apps/[id].get.ts',
  'developer/apps/[id].patch.ts',
  'developer/apps/[id].delete.ts',
  'developer/apps/[id]/logo.post.ts',
  'developer/apps/[id]/secret.post.ts',
  'developer/apps/[id]/webhook-secret.post.ts',
  'developer/apps/[id]/webhook-logs.get.ts',
  'coaching/invite.get.ts',
  'coaching/invite.post.ts',
  'coaching/overview.get.ts',
  'coaching/athletes.get.ts',
  'coaching/athletes/[id].get.ts',
  'coaching/athletes/requests.get.ts',
  'coaching/coaches/[id].delete.ts',
  'coaching/coaches/[id]/status.patch.ts',
  'coaching/athletes/[id].delete.ts',
  'coaching/athletes/[id]/status.patch.ts',
  'coaching/athletes/connect.post.ts',
  'coaching/athletes/invites.get.ts',
  'coaching/athletes/invites.post.ts',
  'coaching/athletes/invites/[inviteId].delete.ts',
  'coaching/athletes/requests/[requestId]/approve.post.ts',
  'coaching/athletes/requests/[requestId]/decline.post.ts',
  'coaching/teams/index.post.ts',
  'coaching/teams/accept.post.ts',
  'coaching/teams/[id].get.ts',
  'coaching/teams/[id].delete.ts',
  'coaching/teams/[id]/roster.get.ts',
  'coaching/teams/[id]/invites.get.ts',
  'coaching/teams/[id]/invites.post.ts',
  'coaching/teams/[id]/invites.delete.ts',
  'coaching/teams/[id]/join-by-code.post.ts',
  'coaching/teams/[id]/members/add.post.ts',
  'coaching/teams/[id]/members/[userId].patch.ts',
  'coaching/teams/[id]/members/[userId].delete.ts',
  'coaching/groups/index.post.ts',
  'coaching/groups/[id].get.ts',
  'coaching/groups/[id].delete.ts',
  'coaching/groups/[id]/members.post.ts',
  'coaching/groups/[id]/members/[athleteId].delete.ts',
  'join/[code].post.ts',
  'integrations/hevy.post.ts',
  'integrations/intervals.post.ts',
  'integrations/liftosaur.post.ts',
  ...PROVIDER_ROUTES
]

/** What a coach does for an athlete while acting as them. */
const COACHING_WORK = [
  'integrations/sync.post.ts',
  'integrations/intervals/sync-profile.post.ts',
  'integrations/status.get.ts',
  'plans/[id].delete.ts',
  'plans/generate.post.ts',
  'plans/generate-block.post.ts',
  'workouts/[id].delete.ts',
  'workouts/[id]/notes.patch.ts',
  'workouts/planned/bulk-delete.post.ts',
  'nutrition/[id]/items.patch.ts',
  'coaching/groups/index.get.ts',
  'coaching/teams/index.get.ts'
]

const COACH = 'coach-1'
const ATHLETE = 'athlete-1'

const call = async (route: string, headers: Record<string, string> = {}) => {
  const { default: handler } = await import(/* @vite-ignore */ `${process.cwd()}/${API}${route}`)
  const event = {
    context: { params: { id: 'some-id' } },
    node: {
      req: { url: '/', headers: { host: 'app.example.com', ...headers }, socket: {} },
      res: { setHeader: () => {}, getHeader: () => undefined, end: () => {} }
    }
  }
  return handler(event).then(
    () => null,
    (error: any) => error
  )
}

const signInAs = (id: string, isAdmin = false) =>
  vi.mocked(getBaseSession).mockResolvedValue({
    user: { id, email: `${id}@example.com`, isAdmin }
  } as any)

const blocked = (error: any) => [401, 403].includes(error?.statusCode) && error

beforeEach(() => {
  touched.length = 0
  signInAs(COACH)
  checkRelationship.mockImplementation(
    async (coachId: string, athleteId: string) => coachId === COACH && athleteId === ATHLETE
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

it('knows the connection routes of all providers', () => {
  expect(PROVIDER_ROUTES.length).toBeGreaterThan(30)
})

describe.each(ACCOUNT_ROUTES)('account route %s', (route) => {
  it('answers 403 and changes nothing while acting as an athlete', async () => {
    const ways: Record<string, string>[] = [
      { 'x-act-as-user': ATHLETE },
      { cookie: `coach_wattz_act_as_user=${ATHLETE}` }
    ]
    for (const headers of ways) {
      expect(await call(route, headers)).toMatchObject({ statusCode: 403 })
      expect(touched).toEqual([])
    }
  })

  it('stays open on the own account', async () => {
    expect(blocked(await call(route))).toBeFalsy()
  })
})

describe.each(COACHING_WORK)('coaching route %s', (route) => {
  it('stays open while acting as an athlete', async () => {
    expect(blocked(await call(route, { 'x-act-as-user': ATHLETE }))).toBeFalsy()
  })
})

it('keeps the present behavior for admin impersonation', async () => {
  signInAs('admin-1', true)
  const headers = { cookie: impersonationCookies(ATHLETE) }
  await call('profile/wellness.delete.ts', headers)
  // The weight in use is read before and after, for the fueling plans
  expect(touched).toEqual(['bodyMeasurementEntry.findFirst', '$transaction'])
})
