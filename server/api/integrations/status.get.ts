import { hasDeveloperAccount } from '../../utils/developer-account'
import { requireAuth } from '../../utils/auth-guard'
import { resolveProviderSyncBlock } from '../../utils/integration-sync-guard'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Get integration status',
    description: 'Returns the status of all connected integrations for the user.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                integrations: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      provider: { type: 'string' },
                      lastSyncAt: { type: 'string', format: 'date-time', nullable: true },
                      syncStatus: { type: 'string', nullable: true },
                      externalUserId: { type: 'string', nullable: true },
                      ingestWorkouts: { type: 'boolean' },
                      errorMessage: { type: 'string', nullable: true }
                    }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Insufficient permissions' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['profile:read'])

  const [user, oauthTokenUsage] = await Promise.all([
    prisma.user.findUnique({
      where: { id: authUser.id },
      select: {
        id: true,
        integrations: {
          select: {
            id: true,
            provider: true,
            lastSyncAt: true,
            syncStatus: true,
            externalUserId: true,
            ingestWorkouts: true,
            settings: true,
            errorMessage: true
          }
        },
        oauthConsents: {
          include: {
            app: {
              select: {
                name: true,
                logoUrl: true
              }
            }
          }
        },
        accounts: {
          where: { provider: 'intervals' },
          select: {
            provider: true,
            access_token: true,
            providerAccountId: true,
            scope: true
          }
        }
      }
    }),
    prisma.oAuthToken.groupBy({
      by: ['appId'],
      where: { userId: authUser.id },
      _max: {
        lastUsedAt: true,
        createdAt: true
      }
    })
  ])

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  const oauthLastActivityByAppId = new Map(
    oauthTokenUsage.map((entry) => [
      entry.appId,
      entry._max.lastUsedAt || entry._max.createdAt || null
    ])
  )

  // Map OAuth consents to a standard integration format
  const oauthIntegrations = user.oauthConsents.map((consent) => ({
    id: consent.id,
    provider: consent.app.name,
    isOAuthApp: true,
    lastSyncAt: oauthLastActivityByAppId.get(consent.appId) || consent.updatedAt,
    syncStatus: 'AUTHORIZED',
    logoUrl: consent.app.logoUrl,
    scopes: consent.scopes
  }))

  const allIntegrations = [...user.integrations, ...oauthIntegrations]

  // A task can be terminated before its finally block runs. Reconcile persisted
  // SYNCING state with Trigger.dev whenever the user reads integration status.
  for (const integration of user.integrations) {
    if (integration.syncStatus !== 'SYNCING') continue

    try {
      const block = await resolveProviderSyncBlock(user.id, integration)
      if (!block.blocked) {
        integration.syncStatus = 'FAILED'
        integration.errorMessage = 'Previous sync did not complete'
      }
    } catch (error) {
      console.error('Failed to reconcile integration sync status', {
        integrationId: integration.id,
        provider: integration.provider,
        error
      })
    }
  }

  // Self-healing: If user has an intervals account but no intervals integration, create it
  const hasIntervalsAccount = user.accounts.some((a) => a.provider === 'intervals')
  const hasIntervalsIntegration = user.integrations.some((i) => i.provider === 'intervals')

  if (hasIntervalsAccount && !hasIntervalsIntegration) {
    const account = user.accounts.find((a) => a.provider === 'intervals')
    if (account?.access_token && !(await hasDeveloperAccount(user.id))) {
      try {
        const newIntegration = await prisma.integration.create({
          data: {
            userId: user.id,
            provider: 'intervals',
            accessToken: account.access_token,
            externalUserId: account.providerAccountId,
            scope: account.scope,
            syncStatus: 'SUCCESS',
            ingestWorkouts: true
          }
        })

        allIntegrations.push({
          id: newIntegration.id,
          provider: newIntegration.provider,
          lastSyncAt: newIntegration.lastSyncAt,
          syncStatus: newIntegration.syncStatus,
          externalUserId: newIntegration.externalUserId,
          ingestWorkouts: newIntegration.ingestWorkouts,
          settings: newIntegration.settings,
          errorMessage: newIntegration.errorMessage
        } as any)

        console.log(`Self-healed missing Intervals.icu integration for user ${user.id}`)
      } catch (error) {
        console.error('Failed to self-heal Intervals.icu integration:', error)
      }
    }
  }

  return {
    integrations: allIntegrations
  }
})
