import { beforeEach, expect, it, vi } from 'vitest'

import { prisma } from '../../../../server/utils/db'
import { stripe } from '../../../../server/utils/stripe'
import { ensureStripeCustomerForUser } from '../../../../server/utils/stripe-customer'

vi.mock('../../../../server/utils/db', () => ({
  prisma: { user: { findUnique: vi.fn(), update: vi.fn() } }
}))
vi.mock('../../../../server/utils/stripe', () => ({
  stripe: {
    customers: { retrieve: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn() },
    subscriptions: { list: vi.fn() }
  }
}))

const user = { id: 'user_1', email: 'a@example.com', name: 'A', stripeCustomerId: 'cus_old' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(stripe.customers.retrieve).mockRejectedValue(
    Object.assign(new Error('No such customer'), { code: 'resource_missing' })
  )
  vi.mocked(stripe.customers.list).mockResolvedValue({ data: [] } as any)
})

it('does not touch the plan of a customer that Stripe does not know', async () => {
  await expect(ensureStripeCustomerForUser(user, { createIfMissing: false })).rejects.toMatchObject(
    { statusCode: 404 }
  )

  expect(prisma.user.update).not.toHaveBeenCalled()
})

it('only links the new customer for a checkout', async () => {
  vi.mocked(stripe.customers.create).mockResolvedValue({ id: 'cus_new' } as any)

  await expect(ensureStripeCustomerForUser(user)).resolves.toEqual({
    customerId: 'cus_new',
    source: 'created'
  })

  expect(vi.mocked(prisma.user.update).mock.calls).toEqual([
    [{ where: { id: 'user_1' }, data: { stripeCustomerId: 'cus_new' } }]
  ])
})
