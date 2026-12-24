import { expect, it, vi } from 'vitest'
import { oauthRepository } from '../../../../../server/utils/repositories/oauthRepository'

const { findConsents, findTokens } = vi.hoisted(() => ({
  findConsents: vi.fn(),
  findTokens: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { oAuthConsent: { findMany: findConsents }, oAuthToken: { findMany: findTokens } }
}))

it('lists the scopes of every live token with those of the latest consent', async () => {
  findConsents.mockResolvedValue([
    { id: 'c1', appId: 'app-1', scopes: ['profile:read'], app: { id: 'app-1' } },
    { id: 'c2', appId: 'app-2', scopes: ['profile:read'], app: { id: 'app-2' } }
  ])
  findTokens.mockResolvedValue([
    { appId: 'app-1', scopes: ['profile:read'] },
    { appId: 'app-1', scopes: ['workout:read', 'workout:write'] }
  ])

  const consents = await oauthRepository.listConsents('user-1')

  expect(consents.map(({ scopes }) => scopes)).toEqual([
    ['profile:read', 'workout:read', 'workout:write'],
    ['profile:read']
  ])
  // Expired tokens and rotated refresh tokens give no access any more.
  const now = expect.any(Date)
  expect(findTokens).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        userId: 'user-1',
        OR: [
          { accessTokenExpiresAt: { gt: now } },
          {
            refreshToken: { not: null },
            refreshTokenRotatedAt: null,
            OR: [{ refreshTokenExpiresAt: null }, { refreshTokenExpiresAt: { gt: now } }]
          }
        ]
      }
    })
  )
})
