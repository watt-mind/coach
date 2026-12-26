import { defineEventHandler, readBody, createError } from 'h3'
import { getServerSession } from '../../../utils/session'
import { executePublicHttpsPing } from '../../../utils/public-https-ping'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const body = await readBody(event)
  const url = typeof body?.url === 'string' ? body.url.trim() : ''
  const method = typeof body?.method === 'string' ? body.method : 'GET'

  if (!url) {
    throw createError({ statusCode: 400, statusMessage: 'URL is required' })
  }

  return executePublicHttpsPing({ url, method })
})
