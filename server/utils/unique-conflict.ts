/**
 * True when a write failed on the given unique index.
 *
 * The shape of `PrismaClientKnownRequestError.meta` differs by query engine
 * and driver adapter version:
 * - Classic engine: `error.meta.target` is the field list directly, e.g.
 *   `["provider", "externalUserId"]`.
 * - Driver adapter engine (this app uses `@prisma/adapter-pg`, see
 *   server/utils/db.ts): `meta.target` does not exist. Prisma instead
 *   constructs the error as `new PrismaClientKnownRequestError(message, code,
 *   { driverAdapterError: originalError })`, so the constraint details are
 *   nested at `meta.driverAdapterError.cause.constraint`:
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
 * ones: `constraint.fields: ["provider", "\"externalUserId\""]`. So quotes
 * around fields (and the index name) are ignored.
 */
export function isUniqueConflict(error: any, index: string, fields: string[]): boolean {
  if (error?.code !== 'P2002') return false
  const unquote = (name: unknown) =>
    typeof name === 'string' ? name.replace(/^"+|"+$/g, '') : name

  const constraint = error.meta?.driverAdapterError?.cause?.constraint
  if (typeof constraint?.index === 'string') return unquote(constraint.index) === index

  const reported: unknown = error.meta?.target ?? constraint?.fields
  if (!Array.isArray(reported)) return false
  const names = reported.map(unquote)
  return fields.every((field) => names.includes(field))
}
