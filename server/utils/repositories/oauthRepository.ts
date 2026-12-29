import type { OAuthToken, Prisma } from '@prisma/client'
import { prisma } from '../db'
import bcrypt from 'bcrypt'
import { v4 as uuidv4 } from 'uuid'
import { validateRedirectUris } from '../oauth/redirect-uri'
import { mcpMetrics } from '../mcp/metrics'

const clientAuthRequiredError = () =>
  Object.assign(new Error('Client secret required'), { oauthError: 'invalid_client' })

/** The grant itself is not usable, as opposed to an error while it was checked. */
const grantRejectedError = (message: string) =>
  Object.assign(new Error(message), { oauthError: 'invalid_grant' })

/**
 * Repository for managing OAuth 2.0 applications and related entities.
 */
const ACCESS_TOKEN_LIFETIME_MS = 3600 * 1000
/** Refreshes that follow each other this closely get the same access token. */
const SHARED_REFRESH_MS = 30 * 1000

export const oauthRepository = {
  async listAppsForUser(userId: string) {
    return prisma.oAuthApp.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        sourceName: true,
        description: true,
        homepageUrl: true,
        logoUrl: true,
        clientId: true,
        redirectUris: true,
        isTrusted: true,
        isOfficial: true,
        isPublic: true,
        isPublicClient: true,
        registrationType: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            tokens: true,
            consents: true
          }
        }
      }
    })
  },

  async getApp(id: string) {
    return prisma.oAuthApp.findUnique({
      where: { id },
      include: {
        _count: { select: { tokens: true, consents: true } },
        owner: {
          select: {
            id: true,
            name: true,
            email: true
          }
        }
      }
    })
  },

  async createApp(
    userId: string,
    data: {
      name: string
      sourceName?: string
      description?: string
      homepageUrl?: string
      redirectUris: string[]
    }
  ) {
    const secret = uuidv4().replace(/-/g, '') + uuidv4().replace(/-/g, '')
    const hashedSecret = await bcrypt.hash(secret, 12)

    const app = await prisma.oAuthApp.create({
      data: {
        name: data.name,
        sourceName: data.sourceName,
        description: data.description,
        homepageUrl: data.homepageUrl,
        redirectUris: data.redirectUris,
        clientSecret: hashedSecret,
        ownerId: userId
      }
    })

    return {
      ...app,
      clientSecret: secret
    }
  },

  async createPublicMcpClient(data: {
    ownerId: string
    name: string
    redirectUris: string[]
    description?: string
    homepageUrl?: string
    registrationType?: 'manual' | 'dcr'
  }) {
    const redirectUris = validateRedirectUris(data.redirectUris)
    const secret = uuidv4().replace(/-/g, '') + uuidv4().replace(/-/g, '')
    const hashedSecret = await bcrypt.hash(secret, 12)

    return prisma.oAuthApp.create({
      data: {
        name: data.name,
        description: data.description || 'Pre-registered MCP client for Cursor',
        homepageUrl: data.homepageUrl,
        redirectUris,
        clientSecret: hashedSecret,
        ownerId: data.ownerId,
        isPublicClient: true,
        registrationType: data.registrationType ?? 'manual'
      },
      select: {
        id: true,
        clientId: true,
        name: true,
        redirectUris: true,
        isPublicClient: true,
        registrationType: true,
        createdAt: true
      }
    })
  },

  async registerPublicClient(data: {
    ownerId: string
    name: string
    redirectUris: string[]
    clientUri?: string
    logoUri?: string
  }) {
    const redirectUris = validateRedirectUris(data.redirectUris)
    const secret = uuidv4().replace(/-/g, '') + uuidv4().replace(/-/g, '')
    const hashedSecret = await bcrypt.hash(secret, 12)

    return prisma.oAuthApp.create({
      data: {
        name: data.name,
        description: 'Dynamically registered MCP client',
        homepageUrl: data.clientUri,
        logoUrl: data.logoUri,
        redirectUris,
        clientSecret: hashedSecret,
        ownerId: data.ownerId,
        isPublicClient: true,
        registrationType: 'dcr'
      },
      select: {
        clientId: true,
        name: true,
        redirectUris: true,
        createdAt: true,
        registrationType: true,
        isPublicClient: true
      }
    })
  },

  async updateApp(
    id: string,
    userId: string,
    data: {
      name?: string
      sourceName?: string | null
      description?: string
      homepageUrl?: string | null
      logoUrl?: string
      redirectUris?: string[]
      webhookSecret?: string | null
      isPublic?: boolean
    }
  ) {
    const result = await prisma.oAuthApp.updateMany({
      where: { id, ownerId: userId },
      data
    })

    if (result.count === 0) {
      throw new Error('App not found or you do not have permission to update it')
    }

    return prisma.oAuthApp.findUnique({ where: { id } })
  },

  async deleteApp(id: string, userId: string) {
    const result = await prisma.oAuthApp.deleteMany({
      where: { id, ownerId: userId }
    })

    if (result.count === 0) {
      throw new Error('App not found or you do not have permission to delete it')
    }

    return true
  },

  async regenerateSecret(id: string, userId: string) {
    const secret = uuidv4().replace(/-/g, '') + uuidv4().replace(/-/g, '')
    const hashedSecret = await bcrypt.hash(secret, 12)

    const result = await prisma.oAuthApp.updateMany({
      where: { id, ownerId: userId },
      data: {
        clientSecret: hashedSecret
      }
    })

    if (result.count === 0) {
      throw new Error('App not found or you do not have permission to modify it')
    }

    return secret
  },

  async regenerateWebhookSecret(id: string, userId: string) {
    const secret = 'wh_' + uuidv4().replace(/-/g, '')

    const result = await prisma.oAuthApp.updateMany({
      where: { id, ownerId: userId },
      data: {
        webhookSecret: secret
      }
    })

    if (result.count === 0) {
      throw new Error('App not found or you do not have permission to modify it')
    }

    return secret
  },

  async isPublicClient(clientId: string) {
    const app = await prisma.oAuthApp.findUnique({
      where: { clientId },
      select: { isPublicClient: true }
    })
    return app?.isPublicClient ?? false
  },

  async verifyClient(clientId: string, clientSecret: string) {
    const app = await prisma.oAuthApp.findUnique({
      where: { clientId }
    })

    if (!app) return null
    if (app.isPublicClient) return null

    const isValid = await bcrypt.compare(clientSecret, app.clientSecret)
    return isValid ? app : null
  },

  async createAuthCode(data: {
    appId: string
    userId: string
    redirectUri: string
    scopes: string[]
    resource?: string
    codeChallenge?: string
    codeChallengeMethod?: string
  }) {
    const crypto = await import('node:crypto')
    const code = crypto.randomBytes(32).toString('hex')

    return prisma.oAuthAuthCode.create({
      data: {
        code,
        appId: data.appId,
        userId: data.userId,
        redirectUri: data.redirectUri,
        scopes: data.scopes,
        resource: data.resource,
        codeChallenge: data.codeChallenge,
        codeChallengeMethod: data.codeChallengeMethod || 'S256',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000)
      }
    })
  },

  async getAuthCode(code: string) {
    return prisma.oAuthAuthCode.findUnique({
      where: { code },
      include: {
        app: true,
        user: true
      }
    })
  },

  async deleteAuthCode(code: string) {
    try {
      return await prisma.oAuthAuthCode.delete({
        where: { code }
      })
    } catch {
      return null
    }
  },

  async redeemAuthCode(
    code: string,
    data: {
      appId: string
      userId: string
      scopes: string[]
      resource?: string
      includeRefreshToken?: boolean
    }
  ) {
    return prisma.$transaction(async (tx) => {
      // The conditional delete is the database-enforced single-use claim.
      // A failed token/consent write rolls it back with the rest of the exchange.
      const claimed = await tx.oAuthAuthCode.deleteMany({
        where: { code, appId: data.appId, userId: data.userId, expiresAt: { gt: new Date() } }
      })
      if (claimed.count === 0) return null
      return this.createToken(data, tx)
    })
  },

  /**
   * The apps a user authorized. The consent row holds the scopes of the latest authorization
   * only, while tokens from earlier ones keep theirs, so `scopes` combines both.
   */
  async listConsents(userId: string) {
    const now = new Date()
    const [consents, tokens] = await Promise.all([
      prisma.oAuthConsent.findMany({
        where: { userId },
        include: {
          app: {
            select: {
              id: true,
              name: true,
              logoUrl: true,
              description: true,
              homepageUrl: true
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.oAuthToken.findMany({
        where: {
          userId,
          OR: [
            { accessTokenExpiresAt: { gt: now } },
            {
              refreshToken: { not: null },
              refreshTokenRotatedAt: null,
              OR: [{ refreshTokenExpiresAt: null }, { refreshTokenExpiresAt: { gt: now } }]
            }
          ]
        },
        select: { appId: true, scopes: true }
      })
    ])

    return consents.map((consent) => ({
      ...consent,
      scopes: [
        ...new Set([
          ...consent.scopes,
          ...tokens.filter(({ appId }) => appId === consent.appId).flatMap(({ scopes }) => scopes)
        ])
      ]
    }))
  },

  /**
   * Removes everything a user granted to an app. Returns whether a consent existed.
   */
  async revokeAppAccess(userId: string, appId: string) {
    const where = { userId, appId }
    // Codes go first: redeemAuthCode claims the code row first, so waiting on that
    // row means the next statement sees the token a concurrent exchange created.
    // The second token delete does the same for a token that a concurrent refresh rotated in.
    const [, , , consents] = await prisma.$transaction([
      prisma.oAuthAuthCode.deleteMany({ where }),
      prisma.oAuthToken.deleteMany({ where }),
      prisma.oAuthToken.deleteMany({ where }),
      prisma.oAuthConsent.deleteMany({ where })
    ])
    return consents.count > 0
  },

  async createToken(
    data: {
      appId: string
      userId: string
      scopes: string[]
      resource?: string
      includeRefreshToken?: boolean
    },
    db: Prisma.TransactionClient = prisma
  ) {
    const crypto = await import('node:crypto')
    const accessToken = crypto.randomBytes(32).toString('hex')
    const refreshToken =
      data.includeRefreshToken === false ? null : crypto.randomBytes(32).toString('hex')

    await db.oAuthConsent.upsert({
      where: {
        userId_appId: {
          userId: data.userId,
          appId: data.appId
        }
      },
      create: {
        userId: data.userId,
        appId: data.appId,
        scopes: data.scopes
      },
      update: {
        scopes: data.scopes
      }
    })

    return db.oAuthToken.create({
      data: {
        accessToken,
        refreshToken,
        appId: data.appId,
        userId: data.userId,
        scopes: data.scopes,
        resource: data.resource,
        accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
        refreshTokenExpiresAt: data.resource ? new Date(Date.now() + 90 * 24 * 3600 * 1000) : null
      }
    })
  },

  async getAccessToken(token: string) {
    return prisma.oAuthToken.findUnique({
      where: { accessToken: token },
      include: {
        user: true,
        app: true
      }
    })
  },

  /**
   * `clientAuthenticated` means that the caller has verified the client secret. A token refreshed
   * that way once needs the secret from then on. Public clients have no secret to send.
   */
  async rotateRefreshToken(
    refreshToken: string,
    options?: { clientId?: string; resource?: string; clientAuthenticated?: boolean }
  ): Promise<OAuthToken | null> {
    const oldToken = await prisma.oAuthToken.findUnique({
      where: { refreshToken },
      include: { app: true }
    })

    if (!oldToken || !oldToken.refreshToken) {
      return null
    }

    if (oldToken.refreshTokenExpiresAt && oldToken.refreshTokenExpiresAt < new Date()) {
      await prisma.oAuthToken.delete({ where: { id: oldToken.id } })
      return null
    }

    if (options?.clientId && oldToken.app.clientId !== options.clientId) {
      throw grantRejectedError('Client mismatch')
    }

    const clientAuthenticated = options?.clientAuthenticated === true
    const lacksClientAuth = !clientAuthenticated && !oldToken.app.isPublicClient
    if (lacksClientAuth && oldToken.clientAuthRequired) throw clientAuthRequiredError()
    const requireClientAuth = clientAuthenticated ? { clientAuthRequired: true } : {}
    const reportMissingSecret = () => {
      if (!lacksClientAuth) return
      console.warn('[OAuth] Confidential client refreshed without a client secret', {
        appId: oldToken.appId
      })
    }

    if (oldToken.resource) {
      if (!options?.resource || options.resource !== oldToken.resource) {
        throw grantRejectedError('Resource mismatch')
      }

      const rejectReuse = async () => {
        const where = {
          appId: oldToken.appId,
          userId: oldToken.userId,
          resource: oldToken.resource
        }
        // The second delete sees a token that a concurrent refresh rotated in while the first waited.
        await prisma.oAuthToken.deleteMany({ where })
        await prisma.oAuthToken.deleteMany({ where })
        mcpMetrics.recordRefreshReuseDetected()
        throw grantRejectedError('Refresh token reuse detected')
      }

      if (oldToken.refreshTokenRotatedAt) return rejectReuse()

      const crypto = await import('node:crypto')
      const accessToken = crypto.randomBytes(32).toString('hex')
      const nextRefreshToken = crypto.randomBytes(32).toString('hex')

      const rotated = await prisma.$transaction(async (tx) => {
        const current = await tx.oAuthToken.findUnique({ where: { refreshToken } })
        if (!current) {
          return null
        }

        const claimed = await tx.oAuthToken.updateMany({
          where: {
            id: current.id,
            refreshTokenRotatedAt: null
          },
          data: {
            refreshTokenRotatedAt: new Date(),
            accessTokenExpiresAt: new Date(0),
            ...requireClientAuth
          }
        })

        if (claimed.count === 0) {
          const latest = await tx.oAuthToken.findUnique({ where: { id: current.id } })
          if (lacksClientAuth && latest?.clientAuthRequired) throw clientAuthRequiredError()
          return 'reused' as const
        }

        const newToken = await tx.oAuthToken.create({
          data: {
            accessToken,
            refreshToken: nextRefreshToken,
            appId: current.appId,
            userId: current.userId,
            scopes: current.scopes,
            resource: current.resource,
            clientAuthRequired: current.clientAuthRequired || clientAuthenticated,
            accessTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
            refreshTokenExpiresAt: new Date(Date.now() + 90 * 24 * 3600 * 1000),
            lastUsedAt: new Date()
          }
        })

        return newToken
      })
      // Revoked outside the transaction, because the rejection would roll it back.
      if (rotated === 'reused') return rejectReuse()
      if (rotated) reportMissingSecret()
      return rotated
    }

    const crypto = await import('node:crypto')
    // Two refreshes at the same moment share one access token. Otherwise the second would end the
    // one that the first has just handed out. The first refresh with the client secret does end
    // it, because the client was not known until then.
    const isShareable =
      (!clientAuthenticated || oldToken.clientAuthRequired) &&
      oldToken.accessTokenExpiresAt.getTime() >
        Date.now() + ACCESS_TOKEN_LIFETIME_MS - SHARED_REFRESH_MS

    // The conditions cover a refresh that finished since the read above.
    const [refreshed] = await prisma.oAuthToken.updateManyAndReturn({
      where: {
        id: oldToken.id,
        accessToken: oldToken.accessToken,
        ...(lacksClientAuth ? { clientAuthRequired: false } : {})
      },
      data: {
        ...(isShareable
          ? {}
          : {
              accessToken: crypto.randomBytes(32).toString('hex'),
              accessTokenExpiresAt: new Date(Date.now() + ACCESS_TOKEN_LIFETIME_MS)
            }),
        lastUsedAt: new Date(),
        ...requireClientAuth
      }
    })
    if (!refreshed) {
      const latest = await prisma.oAuthToken.findUnique({ where: { id: oldToken.id } })
      if (!latest) return null
      if (lacksClientAuth && latest.clientAuthRequired) throw clientAuthRequiredError()
      if (clientAuthenticated && !latest.clientAuthRequired) {
        return this.rotateRefreshToken(refreshToken, options)
      }
      reportMissingSecret()
      return latest
    }
    reportMissingSecret()
    return refreshed
  },

  /**
   * Revokes an access or refresh token. With a clientId, only a token issued to that
   * client is revoked.
   */
  async revokeToken(token: string, clientId?: string) {
    const include = { app: { select: { clientId: true } } }
    const found =
      (await prisma.oAuthToken.findUnique({ where: { accessToken: token }, include })) ??
      (await prisma.oAuthToken.findUnique({ where: { refreshToken: token }, include }))

    if (!found || (clientId && found.app.clientId !== clientId)) return null
    return prisma.oAuthToken.delete({ where: { id: found.id } })
  }
}
