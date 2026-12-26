import { beforeEach, expect, it, vi } from 'vitest'

const prisma = vi.hoisted(() => ({
  user: { findUnique: vi.fn(async () => ({ id: 'user-1' })) },
  integration: {
    findFirst: vi.fn(async () => null),
    delete: vi.fn(async () => Promise.reject(new Error('Record to delete does not exist'))),
    deleteMany: vi.fn(async () => ({ count: 0 }))
  }
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'athlete@example.com' } }))
}))

beforeEach(() => {
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('prisma', prisma)
})

it.each([
  ['Fitbit', () => import('../../../../../server/api/integrations/fitbit/disconnect.delete')],
  ['Hevy', () => import('../../../../../server/api/integrations/hevy/disconnect.delete')],
  ['Oura', () => import('../../../../../server/api/integrations/oura/disconnect.delete')],
  ['Polar', () => import('../../../../../server/api/integrations/polar/disconnect.delete')],
  ['Strava', () => import('../../../../../server/api/integrations/strava/disconnect.delete')],
  ['WHOOP', () => import('../../../../../server/api/integrations/whoop/disconnect.delete')],
  ['Withings', () => import('../../../../../server/api/integrations/withings/disconnect.delete')],
  ['Yazio', () => import('../../../../../server/api/integrations/yazio/disconnect.delete')]
])('answers 404 when %s is not connected (CW-1222)', async (_name, load) => {
  const { default: handler } = await load()
  await expect(handler({} as any)).rejects.toMatchObject({ statusCode: 404 })
})
