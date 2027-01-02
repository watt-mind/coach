import { z } from 'zod'
import { rejectCredentialsForOthers } from '../../utils/acting-as-athlete'
import { logAction } from '../../utils/audit'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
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

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event)
  rejectCredentialsForOthers(event.context.session)

  const parsed = bodySchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Accept the developer statement to continue' })
  }

  const now = new Date()
  const created = await prisma.$transaction(async (tx) => {
    // Only a new account. One that holds an athlete's data must not lose its health consent.
    const { count } = await tx.user.updateMany({
      where: { id: userId, termsAcceptedAt: null, healthConsentAcceptedAt: null },
      data: {
        termsAcceptedAt: now,
        termsVersion: parsed.data.termsVersion,
        privacyPolicyVersion: parsed.data.privacyPolicyVersion,
        developerStatementAcceptedAt: now,
        developerStatementVersion: parsed.data.statementVersion
      }
    })
    if (count === 0) return false
    // Signing up with Strava or Intervals.icu has connected it already. Nothing was fetched yet.
    await tx.integration.deleteMany({ where: { userId } })
    return true
  })
  if (!created) {
    throw createError({ statusCode: 409, message: 'This account is already set up' })
  }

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
