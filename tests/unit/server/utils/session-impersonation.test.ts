import { createEvent, getRequestURL } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getServerSession as getBaseSession } from '#auth'
import impersonate from '../../../../server/api/admin/impersonate.post'
import middleware from '../../../../server/middleware/session-impersonation'
import { getServerSession } from '../../../../server/utils/session'

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async ({ where }: any) => ({
        id: where.id,
        email: `${where.id}@example.com`,
        deactivatedAt: null
      }))
    }
  }
}))
vi.mock('../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: { checkRelationship: vi.fn(async () => false) }
}))

vi.stubGlobal('getRequestURL', getRequestURL)

const makeEvent = (cookie: string, path = '/api/user/me', method = 'GET', body?: any) => {
  const req = new IncomingMessage(new Socket())
  Object.assign(req, { url: path, method, body })
  req.headers = { cookie }
  return createEvent(req, new ServerResponse(req))
}

const setCookies = (event: any) => [event.node.res.getHeader('set-cookie') ?? []].flat() as string[]
const cleared = (event: any) =>
  setCookies(event)
    .filter((cookie) => cookie.includes('Max-Age=0'))
    .map((cookie) => cookie.split('=')[0])
const BOTH = ['auth.impersonated_user_id', 'auth.impersonation_meta']

/** Starts impersonation in the given sign-in session and returns the resulting cookie. */
const startImpersonation = async (session: string) => {
  const event = makeEvent(session, '/api/admin/impersonate', 'POST', { userId: 'athlete' })
  await impersonate(event)
  return setCookies(event)
    .find((cookie) => cookie.startsWith('auth.impersonated_user_id='))!
    .split(';')[0]
}

describe.each(['next-auth.session-token', '__Secure-next-auth.session-token'])(
  'impersonation with %s',
  (name) => {
    beforeEach(() => {
      vi.mocked(getBaseSession).mockResolvedValue({
        user: { id: 'admin', email: 'admin@example.com', isAdmin: true }
      } as any)
    })

    it('applies in the session that started it', async () => {
      const cookie = `${name}=one; ${await startImpersonation(`${name}=one`)}`
      const session = await getServerSession(makeEvent(cookie))
      expect(session?.user).toMatchObject({ id: 'athlete', originalUserId: 'admin' })

      const event = makeEvent(cookie)
      await middleware(event)
      expect(cleared(event)).toEqual([])
      expect(event.context.impersonation).toEqual({ enabled: true, userId: 'athlete' })
    })

    it('does not carry over to a later sign-in', async () => {
      const event = makeEvent(`${name}=two; ${await startImpersonation(`${name}=one`)}`)
      await middleware(event)
      expect(cleared(event)).toEqual(BOTH)
      expect(event.context.impersonation).toBeUndefined()
      expect((await getServerSession(event))?.user?.id).toBe('admin')
    })

    it('ignores a cookie that names no session', async () => {
      const event = makeEvent(`${name}=one; auth.impersonated_user_id=athlete`)
      expect((await getServerSession(event))?.user?.id).toBe('admin')
    })
  }
)

describe('signing out', () => {
  it('clears both impersonation cookies', async () => {
    const event = makeEvent('auth.impersonated_user_id=x', '/api/auth/signout', 'POST')
    await middleware(event)
    expect(cleared(event)).toEqual(BOTH)
  })

  it('leaves other auth requests alone', async () => {
    const event = makeEvent('auth.impersonated_user_id=x', '/api/auth/session')
    await middleware(event)
    expect(cleared(event)).toEqual([])
  })
})
