import { defineEventHandler, createError, getQuery, getRouterParam } from 'h3'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const id = getRouterParam(event, 'id')
  const query = getQuery(event)
  const page = Math.max(1, parseInt(query.page as string) || 1)
  const limit = Math.max(1, Math.min(100, parseInt(query.limit as string) || 50))
  const skip = (page - 1) * limit

  const app = await prisma.oAuthApp.findUnique({
    where: { id },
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
      ownerId: true,
      createdAt: true,
      updatedAt: true,
      owner: {
        select: {
          id: true,
          name: true,
          email: true
        }
      },
      _count: {
        select: {
          consents: true,
          tokens: true
        }
      }
    }
  })

  if (!app) {
    throw createError({ statusCode: 404, statusMessage: 'OAuth Application not found' })
  }

  // Get paginated users who have authorized this app (Consents)
  const consents = await prisma.oAuthConsent.findMany({
    where: { appId: id },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          createdAt: true,
          registrationCountry: true
        }
      }
    },
    orderBy: { createdAt: 'desc' },
    skip,
    take: limit
  })

  const userIds = consents.map((c) => c.userId)
  const latestTokens = userIds.length
    ? await prisma.$queryRaw<{ userId: string; lastUsedAt: Date | null; lastIp: string | null }[]>`
        SELECT DISTINCT ON ("userId") "userId", "lastUsedAt", "lastIp"
        FROM "OAuthToken"
        WHERE "appId" = ${id}
          AND "userId" = ANY(${userIds})
        ORDER BY "userId", "lastUsedAt" DESC NULLS LAST
      `
    : []

  const tokenByUserId = new Map(latestTokens.map((t) => [t.userId, t]))

  const usersWithActivity = consents.map((consent) => {
    const latestToken = tokenByUserId.get(consent.userId)
    return {
      ...consent.user,
      authorizedAt: consent.createdAt,
      lastUsedAt: latestToken?.lastUsedAt,
      lastIp: latestToken?.lastIp
    }
  })

  const total = app._count.consents

  return {
    app,
    users: usersWithActivity,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  }
})
