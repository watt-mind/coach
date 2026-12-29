import { z } from 'zod'
import { getServerSession } from '../../../utils/session'
import { rejectWhileActingAsAthlete } from '../../../utils/acting-as-athlete'
import { encryptCredential } from '../../../utils/credential-encryption'
import { getUserTimezone, formatUserDate } from '../../../utils/date'
import { startImportAfterConnect } from '../../../utils/deferred-provider-ingest'

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Connect Yazio',
    description: 'Connects the Yazio integration using username and password.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['username', 'password'],
            properties: {
              username: { type: 'string' },
              password: { type: 'string' }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                integrationId: { type: 'string' }
              }
            }
          }
        }
      },
      400: { description: 'Missing credentials' },
      401: { description: 'Unauthorized or invalid credentials' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }
  rejectWhileActingAsAthlete(session)

  const body = (await readBody(event)) ?? {}
  const { username, password } = body

  if (!username || typeof password !== 'string' || !password) {
    throw createError({
      statusCode: 400,
      message: 'Username and password are required'
    })
  }

  try {
    // Test credentials by attempting to create client
    const { Yazio } = await import('yazio')
    const yazio = new Yazio({
      credentials: { username, password }
    })

    // Test API call to verify credentials
    const timezone = await getUserTimezone((session.user as any).id)
    const today = formatUserDate(new Date(), timezone, 'yyyy-MM-dd')

    await yazio.user.getDailySummary({ date: today })

    // Store integration
    const storedPassword = encryptCredential(password)
    const integration = await prisma.integration.upsert({
      where: {
        userId_provider: {
          userId: (session.user as any).id,
          provider: 'yazio'
        }
      },
      update: {
        accessToken: username,
        refreshToken: storedPassword,
        syncStatus: 'SUCCESS',
        errorMessage: null
      },
      create: {
        userId: (session.user as any).id,
        provider: 'yazio',
        accessToken: username,
        refreshToken: storedPassword,
        syncStatus: 'SUCCESS'
      }
    })

    await startImportAfterConnect((session.user as any).id, 'yazio')

    return {
      success: true,
      integrationId: integration.id
    }
  } catch (error) {
    // The message only: the error object can carry the request with the credentials.
    console.error(
      'Yazio connection error:',
      error instanceof Error ? error.message : 'Unknown error'
    )
    throw createError({
      statusCode: 401,
      message: 'Invalid Yazio credentials or API error'
    })
  }
})
