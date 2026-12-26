import { vi } from 'vitest'

type Row = Record<string, any>

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return condition.some((item: Row) => matches(row, item))
    if (key === 'NOT') return !matches(row, condition)
    if (key === 'provider_externalId') return matches(row, condition)
    const value = row[key] ?? null
    if (condition === null || typeof condition !== 'object') return value === condition
    return Object.entries(condition as Row).every(([operator, expected]) => {
      if (operator === 'not') return value !== expected
      if (operator === 'in') return expected.includes(value)
      if (operator === 'notIn') return !expected.includes(value)
      if (operator === 'startsWith') return value !== null && value.startsWith(expected)
      if (operator === 'lt') return value !== null && value < expected
      throw new Error(`Unsupported filter '${operator}'`)
    })
  })
}

/**
 * In-memory users and provider rows, enough to run the real entitlement recompute.
 * A transaction that locks a user waits for the previous one and is undone when it fails.
 */
export function createSubscriptionDb() {
  const users: Row[] = []
  const rows: Row[] = []
  // Writes in order, prefixed with `tx:` when made through a transaction client.
  const writes: string[] = []
  const locks = new Map<string, Promise<void>>()
  let viaTransaction = false
  const written = (name: string) => writes.push(viaTransaction ? `tx:${name}` : name)
  const copy = (row?: Row) => (row ? { ...row } : null)

  const findOne = (table: Row[]) =>
    vi.fn(async ({ where }: Row) => copy(table.find((r) => matches(r, where))))
  const findMany = (table: Row[]) =>
    vi.fn(async ({ where }: Row) => table.filter((r) => matches(r, where)).map((r) => ({ ...r })))

  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }: Row) => {
        const user = copy(users.find((r) => matches(r, where)))
        if (!user) return null
        const providerSubscriptions = rows.filter((r) => r.userId === user.id)
        return { ...user, providerSubscriptions: providerSubscriptions.map((r) => ({ ...r })) }
      }),
      findUniqueOrThrow: findOne(users),
      findMany: findMany(users),
      update: vi.fn(async ({ where, data }: Row) => {
        written('user.update')
        const user = users.find((r) => matches(r, where))
        if (!user) throw new Error('User not found')
        return { ...Object.assign(user, data) }
      })
    },
    providerSubscription: {
      findUnique: findOne(rows),
      findFirst: findOne(rows),
      findMany: findMany(rows),
      createMany: vi.fn(async ({ data, skipDuplicates }: Row) => {
        const created = data.filter(
          (item: Row) =>
            !rows.some((r) => r.provider === item.provider && r.externalId === item.externalId)
        )
        if (!skipDuplicates && created.length < data.length) throw new Error('Duplicate row')
        rows.push(...created.map((item: Row) => ({ ...item })))
        return { count: created.length }
      }),
      updateMany: vi.fn(async ({ where, data }: Row) => {
        written('providerSubscription.updateMany')
        const found = rows.filter((r) => matches(r, where))
        found.forEach((r) => Object.assign(r, data))
        return { count: found.length }
      }),
      upsert: vi.fn(async ({ where, create, update }: Row) => {
        written('providerSubscription.upsert')
        const existing = rows.find((r) => matches(r, where))
        if (existing) return { ...Object.assign(existing, update) }
        rows.push({ ...create })
        return { ...create }
      })
    },
    partnerCampaignRedemption: { findFirst: vi.fn(async (): Promise<Row | null> => null) },
    auditLog: { create: vi.fn(async () => ({})) }
  }

  const transactionTable = (table: Row) =>
    Object.fromEntries(
      Object.entries(table).map(([method, call]) => [
        method,
        (...args: unknown[]) => {
          viaTransaction = true
          try {
            return call(...args)
          } finally {
            viaTransaction = false
          }
        }
      ])
    )

  const $transaction = vi.fn(async (run: (tx: any) => Promise<unknown>) => {
    let release: (() => void) | undefined
    let before: Row[][] = []
    const tx = {
      user: transactionTable(prisma.user),
      providerSubscription: transactionTable(prisma.providerSubscription),
      $queryRaw: async (sql: TemplateStringsArray, userId: string) => {
        const query = sql.join('?').trim()
        if (query === 'SELECT 1') return []
        if (query.includes('pg_try_advisory_xact_lock')) return [{ locked: true }]
        if (!/FROM "User" WHERE "id" = .* FOR (NO KEY )?UPDATE/.test(sql.join('?'))) {
          throw new Error('Unsupported query')
        }
        const previous = locks.get(userId)
        locks.set(userId, new Promise((resolve) => (release = resolve)))
        await previous
        before = structuredClone([users, rows])
        return [{ id: userId }]
      }
    }
    try {
      return await run(tx)
    } catch (error) {
      if (release) [users, rows].forEach((table, i) => table.splice(0, table.length, ...before[i]!))
      throw error
    } finally {
      release?.()
    }
  })

  return {
    writes,
    prisma: { ...prisma, $transaction },
    users,
    rows,
    seed(user: Row, providerRows: Row[] = []) {
      users.splice(0, users.length, {
        subscriptionTier: 'FREE',
        subscriptionStatus: 'NONE',
        subscriptionPeriodEnd: null,
        subscriptionStartedAt: null,
        stripeSubscriptionId: null,
        pendingSubscriptionTier: null,
        pendingSubscriptionPeriodEnd: null,
        ...user
      })
      rows.splice(0, rows.length, ...providerRows.map((r) => ({ userId: user.id, ...r })))
    }
  }
}
