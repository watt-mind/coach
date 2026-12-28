import { describe, expect, it, vi } from 'vitest'
import { auditLogRepository } from '../../../../../server/utils/repositories/auditLogRepository'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/audit', () => ({ withActingAdmin: (data: any) => data }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { auditLog: { findFirst: vi.fn(async () => null) } }
}))
vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const complete = async (valueType: string) =>
  (await import('../../../../../server/api/user/onboarding/complete.post')).default({
    body: { valueType }
  } as any)

describe('POST /api/user/onboarding/complete', () => {
  it.each([
    ['setup_dismissed', 'SETUP_DISMISSED'],
    ['dashboard_insight', 'FIRST_VALUE_VIEWED']
  ])('records %s as %s', async (valueType, action) => {
    await complete(valueType)

    expect(auditLogRepository.log).toHaveBeenLastCalledWith(expect.objectContaining({ action }))
  })
})
