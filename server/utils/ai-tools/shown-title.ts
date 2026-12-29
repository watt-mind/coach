import { createError } from 'h3'

/** The titles are what the athlete saw on the approval, so they must belong to the IDs. */
export function assertSameTitle(title: string, shown: string) {
  const [stored, given] = [title, shown].map((text) =>
    text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  ) as [string, string]
  if (stored === given || (given && (stored.includes(given) || given.includes(stored)))) return
  throw createError({
    statusCode: 409,
    message: `This is "${title}", not "${shown}". Nothing was changed. Look up the right IDs and ask the athlete again.`
  })
}
