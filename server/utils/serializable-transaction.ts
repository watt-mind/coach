import type { Prisma } from '@prisma/client'
import { prisma } from './db'

const ATTEMPTS = 3

/** Runs a transaction as if alone. Prisma ends the losing one of two overlapping runs with P2034. */
export async function runSerializable<T>(
  change: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(change, { isolationLevel: 'Serializable' })
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2034' || attempt === ATTEMPTS) throw error
    }
  }
}
