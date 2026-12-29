import { beforeEach, describe, expect, it, vi } from 'vitest'
import { oauthRepository } from '../../../../../server/utils/repositories/oauthRepository'

const db = vi.hoisted(() => ({ prisma: {} as any }))
vi.mock('../../../../../server/utils/db', () => db)

const resource = 'https://app.example.com/mcp'
const future = new Date(Date.now() + 60_000)
const token = (overrides = {}) => ({
  id: 'token_1',
  accessToken: 'access_1',
  refreshToken: 'refresh_1',
  accessTokenExpiresAt: future,
  refreshTokenExpiresAt: future as Date | null,
  refreshTokenRotatedAt: null as Date | null,
  clientAuthRequired: false,
  appId: 'app',
  userId: 'user',
  scopes: ['profile:read'],
  resource: resource as string | null,
  ...overrides
})
type Token = ReturnType<typeof token>

let committed: Token[]

const matches = (row: any, where: any) =>
  Object.entries(where).every(([key, value]) => row[key] === value)

/** Transactions run one after another on a copy that is only kept when they succeed. */
function tokenTable(get: () => Token[], set: (rows: Token[]) => void) {
  return {
    findUnique: async ({ where }: any) => {
      const row = get().find((item) => matches(item, where))
      return row ? { ...row, app: { clientId: 'client' } } : null
    },
    updateMany: async ({ where, data }: any) => {
      const found = get().filter((item) => matches(item, where))
      found.forEach((item) => Object.assign(item, data))
      return { count: found.length }
    },
    updateManyAndReturn: async ({ where, data }: any) =>
      get()
        .filter((item) => matches(item, where))
        .map((item) => Object.assign(item, data)),
    create: async ({ data }: any) => {
      const row = { id: `token_${data.refreshToken}`, refreshTokenRotatedAt: null, ...data }
      get().push(row)
      return row
    },
    delete: async ({ where }: any) => set(get().filter((item) => !matches(item, where))),
    deleteMany: async ({ where }: any) => {
      const kept = get().filter((item) => !matches(item, where))
      const count = get().length - kept.length
      set(kept)
      return { count }
    }
  }
}

const rotate = (refreshToken = 'refresh_1', options = {}) =>
  oauthRepository.rotateRefreshToken(refreshToken, { clientId: 'client', resource, ...options })
const others = [
  token({ id: 'other_user', userId: 'user_2', refreshToken: 'r2' }),
  token({ id: 'other_app', appId: 'app_2', refreshToken: 'r3' }),
  token({ id: 'other_resource', resource: 'https://other.example.com/mcp', refreshToken: 'r4' })
]
const ids = () => committed.map((item) => item.id)

beforeEach(() => {
  committed = [token(), ...others.map((item) => ({ ...item }))]
  let queue: Promise<unknown> = Promise.resolve()
  db.prisma.oAuthToken = tokenTable(
    () => committed,
    (rows) => (committed = rows)
  )
  db.prisma.$transaction = (run: any) => {
    const result = queue.then(async () => {
      let tentative = structuredClone(committed)
      const value = await run({
        oAuthToken: tokenTable(
          () => tentative,
          (rows) => (tentative = rows)
        )
      })
      committed = tentative
      return value
    })
    queue = result.catch(() => {})
    return result
  }
})

describe('refresh token rotation', () => {
  it('rotates once and ends the previous access token', async () => {
    const next = await rotate()

    expect(next).toMatchObject({ appId: 'app', userId: 'user', resource })
    expect(next!.refreshToken).not.toBe('refresh_1')
    expect(committed[0]).toMatchObject({
      accessTokenExpiresAt: new Date(0),
      refreshTokenRotatedAt: expect.any(Date)
    })
    expect(committed).toHaveLength(5)
  })

  it('revokes every token of the grant when two refreshes use the same token', async () => {
    const read = db.prisma.oAuthToken.findUnique
    let reads = 0
    let release = () => {}
    const bothRead = new Promise<void>((resolve) => (release = resolve))
    db.prisma.oAuthToken.findUnique = async (args: any) => {
      const row = await read(args)
      if (++reads === 2) release()
      await bothRead
      return row
    }

    const results = await Promise.allSettled([rotate(), rotate()])

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: new Error('Refresh token reuse detected')
    })
    expect(ids()).toEqual(['other_user', 'other_app', 'other_resource'])
  })

  it('revokes every token of the grant when a used token comes back later', async () => {
    const next = await rotate()

    await expect(rotate()).rejects.toMatchObject({
      message: 'Refresh token reuse detected',
      oauthError: 'invalid_grant'
    })

    expect(ids()).toEqual(['other_user', 'other_app', 'other_resource'])
    await expect(rotate(next!.refreshToken!)).resolves.toBeNull()
  })

  it('does not issue a token when the revocation fails', async () => {
    await rotate()
    db.prisma.oAuthToken.deleteMany = async () => {
      throw new Error('Database unavailable')
    }

    await expect(rotate()).rejects.toThrow('Database unavailable')
  })

  it('returns nothing for a missing or expired token', async () => {
    await expect(rotate('unknown')).resolves.toBeNull()

    committed[0]!.refreshTokenExpiresAt = new Date(0)
    await expect(rotate()).resolves.toBeNull()
    expect(ids()).not.toContain('token_1')
  })

  it.each([
    [{ clientId: 'other' }, 'Client mismatch'],
    [{ resource: 'https://other.example.com/mcp' }, 'Resource mismatch'],
    [{ resource: undefined }, 'Resource mismatch']
  ])('changes nothing for %o', async (options, message) => {
    const before = structuredClone(committed)

    await expect(rotate('refresh_1', options)).rejects.toMatchObject({
      message,
      oauthError: 'invalid_grant'
    })

    expect(committed).toEqual(before)
  })

  it('keeps the refresh token of a grant without a resource', async () => {
    committed = [token({ resource: null, refreshTokenExpiresAt: null })]

    for (let i = 0; i < 2; i++) {
      await expect(rotate('refresh_1', { resource: undefined })).resolves.toMatchObject({
        refreshToken: 'refresh_1'
      })
    }
    expect(committed).toHaveLength(1)
    expect(committed[0]!.accessToken).not.toBe('access_1')
  })
})

describe('refreshes of an app without a resource at the same moment', () => {
  const refresh = (options = {}) =>
    oauthRepository.rotateRefreshToken('refresh_1', { clientId: 'client', ...options })

  beforeEach(() => {
    committed = [token({ resource: null, refreshTokenExpiresAt: null })]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('share one access token, so none ends the other', async () => {
    const [first, second] = await Promise.all([refresh(), refresh()])
    const third = await refresh()

    expect(first!.accessToken).not.toBe('access_1')
    expect(second!.accessToken).toBe(first!.accessToken)
    expect(third!.accessToken).toBe(first!.accessToken)
    expect(committed[0]!.accessToken).toBe(first!.accessToken)
  })

  it('get a new access token again once the shared one is older', async () => {
    const first = (await refresh())!.accessToken
    committed[0]!.accessTokenExpiresAt = new Date(Date.now() + 3500 * 1000)

    expect((await refresh())!.accessToken).not.toBe(first)
  })

  it('end an access token issued without the client secret once the secret is sent', async () => {
    const issued = (options?: object) => refresh(options).then((row) => row!.accessToken)
    const [open, known] = await Promise.all([issued(), issued({ clientAuthenticated: true })])
    expect(known).not.toBe(open)
    expect(committed[0]!.accessToken).toBe(known)

    const again = await refresh({ clientAuthenticated: true })
    expect(again!.accessToken).toBe(known)
  })

  it('still require the client secret after one of them sent it', async () => {
    await Promise.all([refresh(), refresh({ clientAuthenticated: true })])

    expect(committed[0]!.clientAuthRequired).toBe(true)
    await expect(refresh()).rejects.toMatchObject({ oauthError: 'invalid_client' })
  })
})
