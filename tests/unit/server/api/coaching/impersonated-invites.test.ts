import { expect, it, vi } from 'vitest'

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete-1' })
}))
const prisma = vi.hoisted(() => new Proxy({}, { get: () => expect.unreachable('database used') }))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.stubGlobal('prisma', prisma)
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', () => 'id-1')
vi.stubGlobal('readBody', async () => ({}))
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

// An invite or a secret outlives the hour an admin views an account.
it.each([
  ['coaching/invite', () => import('../../../../../server/api/coaching/invite.post')],
  ['join/[code]', () => import('../../../../../server/api/join/[code].post')],
  ['athletes/invites', () => import('../../../../../server/api/coaching/athletes/invites.post')],
  ['athletes/connect', () => import('../../../../../server/api/coaching/athletes/connect.post')],
  [
    'teams/[id]/invites',
    () => import('../../../../../server/api/coaching/teams/[id]/invites.post')
  ],
  ['teams/accept', () => import('../../../../../server/api/coaching/teams/accept.post')],
  ['apps/[id]/secret', () => import('../../../../../server/api/developer/apps/[id]/secret.post')],
  [
    'apps/[id]/webhook-secret',
    () => import('../../../../../server/api/developer/apps/[id]/webhook-secret.post')
  ]
])('%s refuses an admin who views another account', async (_name, load) => {
  const handler = (await load()).default as any
  await expect(
    handler({ context: { session: { user: { id: 'athlete-1', isImpersonating: true } } } })
  ).rejects.toMatchObject({ statusCode: 403 })
})
