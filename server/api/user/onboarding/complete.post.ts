import { z } from 'zod'
import { requireAuth } from '../../../utils/auth-guard'
import { withActingAdmin } from '../../../utils/audit'
import { auditLogRepository } from '../../../utils/repositories/auditLogRepository'
import { prisma } from '../../../utils/db'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'], { allowOAuth: 'official' })

  const body = await readBody(event).catch(() => ({}))
  const valueType = typeof body?.valueType === 'string' ? body.valueType : 'dashboard_insight'

  // Closing the setup card is not having seen an insight.
  const action = valueType === 'setup_dismissed' ? 'SETUP_DISMISSED' : 'FIRST_VALUE_VIEWED'

  const existing = await prisma.auditLog.findFirst({
    where: {
      userId: user.id,
      action
    },
    select: { id: true }
  })

  if (!existing) {
    await auditLogRepository.log({
      userId: user.id,
      action,
      metadata: withActingAdmin({ value_type: valueType }, event)
    })
  }

  return { success: true }
})
