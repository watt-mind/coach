import { getHeader } from 'h3'
import type { H3Event } from 'h3'

/**
 * Validates an API key from the request headers.
 * Looks for 'X-API-Key' header.
 *
 * @returns The user associated with the key if valid, null otherwise.
 */
export async function validateApiKey(event: H3Event) {
  let apiKey: string | undefined

  if (event && event.node && event.node.req) {
    apiKey = getHeader(event, 'X-API-Key') || getHeader(event, 'x-api-key')
  }

  if (!apiKey && event) {
    const headers =
      (event as any).headers || (event as any).node?.req?.headers || (event as any).req?.headers
    if (headers) {
      apiKey = headers['x-api-key'] || headers['X-API-Key'] || headers['x-api-key']
    }
  }

  if (!apiKey) {
    return null
  }

  // Hash the incoming key to compare with stored hash
  const hashedKey = hashApiKey(apiKey)

  const keyRecord = await prisma.apiKey.findUnique({
    where: {
      key: hashedKey
    },
    include: {
      user: true
    }
  })

  if (!keyRecord) {
    return null
  }

  // Check expiration if set
  if (keyRecord.expiresAt && keyRecord.expiresAt < new Date()) {
    return null
  }

  // Update last used timestamp (async, don't block)
  prisma.apiKey
    .update({
      where: { id: keyRecord.id },
      data: { lastUsedAt: new Date() }
    })
    .catch((err) => console.error('Failed to update API key lastUsedAt:', err))

  // Tells the uploads of one key from those of others
  if (event.context) event.context.apiKeyId = keyRecord.id
  return keyRecord.user
}

/**
 * Ensures the request is authenticated via valid API key.
 * Sets event.context.user if valid.
 */
export async function requireApiKeyAuth(event: H3Event) {
  // Try API key
  const user = await validateApiKey(event)
  if (user) {
    event.context.user = user
    return user
  }

  throw createError({
    statusCode: 401,
    message: 'Unauthorized'
  })
}
