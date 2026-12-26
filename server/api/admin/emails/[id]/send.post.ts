import { EmailDeliveryService } from '../../../../utils/services/emailDeliveryService'
import { EmailNotSendableError } from '../../../../utils/integration-errors'
import { getServerSession } from '../../../../utils/session'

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
    throw createError({ statusCode: 400, statusMessage: 'Missing ID' })
  }

  try {
    const updated = await EmailDeliveryService.dispatch(id)
    return { success: updated.status === 'SENT', data: updated }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    if (error instanceof EmailNotSendableError) {
      throw createError({ statusCode: 409, message: error.message })
    }
    console.error('Failed to manually send email:', error)

    throw createError({
      statusCode: 500,
      // Admins only, and they need the reason (missing body, Resend not set up).
      message: error?.message || 'Failed to send email'
    })
  }
})
