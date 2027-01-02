import { z } from 'zod'
import { rejectCredentialsForOthers } from '../../utils/acting-as-athlete'
import { logAction } from '../../utils/audit'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { dropServiceTokens } from '../../utils/developer-account'
import { revokeStravaAuthorization } from '../../utils/strava'
import {
  DEVELOPER_STATEMENT_VERSION,
  PRIVACY_POLICY_VERSION,
  TERMS_OF_SERVICE_VERSION
} from '../../../shared/policy-versions'

const bodySchema = z.object({
  termsVersion: z.literal(TERMS_OF_SERVICE_VERSION),
  privacyPolicyVersion: z.literal(PRIVACY_POLICY_VERSION),
  statementVersion: z.literal(DEVELOPER_STATEMENT_VERSION),
  termsAccepted: z.literal(true),
  testDataOnly: z.literal(true)
})

const alreadySetUp = () =>
  createError({ statusCode: 409, message: 'This account is already set up' })

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event)
  rejectCredentialsForOthers(event.context.session)

  const parsed = bodySchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Accept the developer statement to continue' })
  }

  // Only a new account. One that holds an athlete's data stays what it is, also when it is from
  // before we asked for consent.
  const newAccount = {
    id: userId,
    termsAcceptedAt: null,
    healthConsentAcceptedAt: null,
    workouts: { none: {} },
    wellness: { none: {} },
    nutrition: { none: {} },
    plannedWorkouts: { none: {} }
  }
  const user = await prisma.user.findFirst({
    where: newAccount,
    select: {
      integrations: {
        where: { provider: 'strava' },
        select: { id: true, accessToken: true, refreshToken: true }
      }
    }
  })
  if (!user) throw alreadySetUp()

  // Signing up with Strava or Intervals.icu has connected it already. Nothing was fetched yet.
  for (const integration of user.integrations) {
    if (!(await revokeStravaAuthorization(integration))) {
      // Keep the tokens: without them the authorization could not be revoked later.
      throw createError({
        statusCode: 502,
        message: 'Strava could not confirm the disconnect. Please try again in a few minutes.'
      })
    }
  }

  const now = new Date()
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: newAccount,
      data: {
        termsAcceptedAt: now,
        termsVersion: parsed.data.termsVersion,
        privacyPolicyVersion: parsed.data.privacyPolicyVersion,
        developerStatementAcceptedAt: now,
        developerStatementVersion: parsed.data.statementVersion
      }
    })
    if (count === 0) throw alreadySetUp()
    await tx.integration.deleteMany({ where: { userId } })
    await dropServiceTokens(tx, userId)
  })

  await logAction({
    userId,
    action: 'DEVELOPER_ACCOUNT_CREATED',
    resourceType: 'User',
    resourceId: userId,
    metadata: { statementVersion: parsed.data.statementVersion },
    event
  })

  return { success: true }
})
