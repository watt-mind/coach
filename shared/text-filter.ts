/**
 * Text for a Prisma filter that becomes a LIKE pattern in Postgres: `contains`, `startsWith` and
 * everything without case. Prisma doesn't escape its wildcards, so `%` would match every row.
 */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/** The Prisma filter for a field that holds this text, in any case. */
export const containsText = (text: string) => ({
  contains: escapeLike(text),
  mode: 'insensitive' as const
})
