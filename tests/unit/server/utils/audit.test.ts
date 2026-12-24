import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession as getBaseSession } from '#auth'
import { impersonationCookies } from '../../mocks/impersonation-cookies'
import { logAction } from '../../../../server/utils/audit'
import { getServerSession } from '../../../../server/utils/session'

const { create } = vi.hoisted(() => ({ create: vi.fn(async (_args: any) => ({})) }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    auditLog: { create },
    user: { findUnique: vi.fn(async ({ where }: any) => ({ id: where.id, deactivatedAt: null })) }
  }
}))
vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { checkRelationship: vi.fn(async () => false) }
}))

const makeEvent = async (isAdmin: boolean, cookie = '') => {
  vi.mocked(getBaseSession).mockResolvedValue({ user: { id: 'signed-in', isAdmin } } as any)
  const event: any = {
    context: {},
    node: {
      req: {
        headers: { cookie, 'user-agent': 'test', 'x-original-user-id': 'from-header' },
        socket: { remoteAddress: '127.0.0.1' }
      }
    }
  }
  await getServerSession(event)
  return event
}

const update = {
  userId: 'athlete',
  action: 'OAUTH_APP_UPDATED',
  resourceType: 'OAuthApp',
  resourceId: 'app-1',
  metadata: { changes: { name: 'New', webhookSecret: '[REDACTED]' } }
}
const rotation = {
  userId: 'athlete',
  action: 'OAUTH_APP_SECRET_REGENERATED',
  resourceType: 'OAuthApp',
  resourceId: 'app-1'
}
const stored = () => create.mock.calls[0]![0].data

describe('audit records during impersonation (CW-981)', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([update, rotation])('names the admin for $action', async (options) => {
    await logAction({ ...options, event: await makeEvent(true, impersonationCookies('athlete')) })

    expect(stored()).toMatchObject({ ...options, userAgent: 'test', ipAddress: '127.0.0.1' })
    expect(stored().metadata).toEqual({
      ...(options as typeof update).metadata,
      impersonation: { actorUserId: 'signed-in' }
    })
  })

  it.each([
    ['a normal session', false, ''],
    ['an admin who is not impersonating', true, ''],
    ['a non-admin with an impersonation cookie', false, impersonationCookies('athlete')]
  ])('adds nothing for %s', async (_name, isAdmin, cookie) => {
    const event = await makeEvent(isAdmin, cookie)
    await logAction({ ...update, event })
    await logAction({ ...rotation, event })
    expect(stored().metadata).toEqual(update.metadata)
    expect(create.mock.calls[1]![0].data.metadata).toBeUndefined()
  })

  it('adds nothing for system calls without a request', async () => {
    await logAction(update)
    expect(stored().metadata).toEqual(update.metadata)
  })
})
