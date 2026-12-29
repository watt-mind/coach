import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import { prisma } from './db'

const LOCK_TIMEOUT_MS = 30_000

/** For Stripe calls made under the lock, which keeps a database connection busy. */
export const STRIPE_OPTIONS = { timeout: 10_000, maxNetworkRetries: 1 }

/**
 * A checkout takes up to two of this process's database connections (10 by default), also while it
 * waits for Stripe. The limit leaves the rest to other requests when Stripe is slow.
 */
const MAX_CHECKOUTS_PER_PROCESS = 3
let runningCheckouts = 0

export function checkoutBusyError() {
  return createError({
    statusCode: 409,
    message: 'A checkout is already being opened for your account. Please try again in a minute.',
    data: { code: 'CHECKOUT_IN_PROGRESS' }
  })
}

function tooManyCheckoutsError() {
  return createError({
    statusCode: 503,
    message: 'Checkout is busy right now. Please try again in a minute.',
    data: { code: 'CHECKOUT_BUSY' }
  })
}

/**
 * Open one checkout or change one plan per user at a time, across all server processes. A second
 * request is refused instead of queued, so that waiting requests cannot use up the database
 * connections. `assertHeld` throws once the transaction, and with it the lock, has timed out.
 */
export async function withCheckoutLock<T>(
  userId: string,
  run: (tx: Prisma.TransactionClient, assertHeld: () => Promise<unknown>) => Promise<T>
) {
  if (runningCheckouts >= MAX_CHECKOUTS_PER_PROCESS) throw tooManyCheckoutsError()
  runningCheckouts++
  try {
    return await prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${`stripe-checkout:${userId}`}, 0)) AS "locked"`
        if (!lock?.locked) throw checkoutBusyError()
        return await run(tx, () => tx.$queryRaw`SELECT 1`)
      },
      { maxWait: 5_000, timeout: LOCK_TIMEOUT_MS }
    )
  } finally {
    runningCheckouts--
  }
}
