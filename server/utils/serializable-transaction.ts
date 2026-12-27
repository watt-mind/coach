import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { USER_LOCK_TRANSACTION } from './user-lock'

const ATTEMPTS = 3
/** Postgres: serialization failure and deadlock. */
const CONFLICT_CODES = ['40001', '40P01']

/** P2034 from Prisma's queries, P2010 from raw ones, and the driver's own error from the commit. */
function isConflict(error: any): boolean {
  const cause = error?.cause ?? error?.meta?.driverAdapterError?.cause
  return (
    error?.code === 'P2034' ||
    CONFLICT_CODES.includes(cause?.originalCode) ||
    (error?.code === 'P2010' && CONFLICT_CODES.includes(error.meta?.code))
  )
}

/** Runs a transaction as if alone; the losing one of two overlapping runs starts again. */
export async function runSerializable<T>(
  change: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(change, {
        ...USER_LOCK_TRANSACTION,
        isolationLevel: 'Serializable'
      })
    } catch (error) {
      if (attempt === ATTEMPTS || !isConflict(error)) throw error
    }
  }
}
