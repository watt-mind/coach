import { createError, defineEventHandler, getRouterParam } from 'h3'
import { prisma } from '../../../utils/db'
import { getServerSession } from '../../../utils/session'

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.isAdmin) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden'
    })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Missing email delivery ID'
    })
  }

  const delivery = await prisma.emailDelivery.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, email: true, name: true } }
    }
  })

  if (!delivery) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Email delivery not found'
    })
  }

  return delivery
})
