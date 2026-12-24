const EXTERNAL_USER_ID_CONSTRAINT = 'Integration_provider_externalUserId_key'

/**
 * True when an Integration write failed because the provider account is connected to another
 * user already (the unique index on provider and externalUserId).
 *
 * The shape of `PrismaClientKnownRequestError.meta` differs by query engine
 * and driver adapter version:
 * - Classic engine: `error.meta.target` is the field list directly, e.g.
 *   `["provider", "externalUserId"]`.
 * - Driver adapter engine (this app uses `@prisma/adapter-pg`, see
 *   server/utils/db.ts): `meta.target` does not exist. Prisma instead
 *   constructs the error as `new PrismaClientKnownRequestError(message, code,
 *   { driverAdapterError: originalError })`, so the constraint details are
 *   nested at `meta.driverAdapterError.cause.constraint` (same finding used
 *   in emailDeliveryService.ts's isEmailDeliveryIdempotencyKeyConflict):
 *   - @prisma/adapter-pg >= 7.10.0 reports the violated index by name,
 *     `constraint: { index: 'Integration_provider_externalUserId_key' }`,
 *     whenever Postgres supplies the constraint name (it always does for
 *     23505). Verified against @prisma/adapter-pg 7.10.1 `dist/index.js`.
 *   - @prisma/adapter-pg 7.8.x reported the column list parsed from the
 *     error detail, `constraint: { fields: [...] }`.
 *
 * One extra wrinkle with the 7.8.x field list, verified against a live
 * Postgres 16 + @prisma/adapter-pg 7.8.0 instance: for a *multi-column*
 * unique index, the field list is derived from Postgres's own rendering of
 * the index definition, which quotes camelCase identifiers but not lowercase
 * ones. A real violation of this exact constraint reported
 * `constraint.fields: ["provider", "\"externalUserId\""]` - note the second
 * entry carries literal embedded double-quote characters that a naive
 * `.includes('externalUserId')` check would silently fail to match. We strip
 * surrounding quotes from every field (and from the index name) before
 * comparing to stay correct regardless of which shape/quoting shows up.
 */
export function isExternalAccountConflict(error: any): boolean {
  if (!error || error.code !== 'P2002') return false
  const constraint = error?.meta?.driverAdapterError?.cause?.constraint
  if (typeof constraint?.index === 'string') {
    return constraint.index.replace(/^"+|"+$/g, '') === EXTERNAL_USER_ID_CONSTRAINT
  }
  const rawFields: unknown = error?.meta?.target ?? constraint?.fields
  if (!Array.isArray(rawFields)) return false
  const fields = rawFields.map((f) => (typeof f === 'string' ? f.replace(/^"+|"+$/g, '') : f))
  return fields.includes('provider') && fields.includes('externalUserId')
}
