import { defineEventHandler, createError, getQuery } from 'h3'
import { getServerSession } from '../../../../utils/session'
import { getAdminQuotaNearLimits } from '../../../../utils/admin-quota-usage'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const query = getQuery(event)
  const showAll = query.all === 'true'
  const nearLimits = await getAdminQuotaNearLimits({ showAll })

  return {
    nearLimits,
    showAll
  }
})
