import { createError, setHeader } from 'h3'
import { findPendingHandoffUser } from '../../../utils/app-web-handoff'
import { findSessionUser } from '../../../utils/auth-account-linking'

defineRouteMeta({
  openAPI: {
    tags: ['Auth'],
    summary: 'Show the app→web sign-in waiting for confirmation',
    responses: {
      200: { description: 'Account to sign in as, and the account it replaces' },
      404: { description: 'Nothing to confirm in this browser' }
    }
  }
})

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')

  const user = await findPendingHandoffUser(event)
  if (!user) throw createError({ statusCode: 404, message: 'No sign-in to confirm' })

  const current = await findSessionUser(event)
  return {
    user: { id: user.id, name: user.name, email: user.email },
    replaces:
      current && current.id !== user.id ? { name: current.name, email: current.email } : null
  }
})
