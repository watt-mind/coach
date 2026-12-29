import { createError } from 'h3'

/** What the description of each shown title asks of the model. */
export const SHOWN_TITLE = 'exactly as the tools returned it, with nothing added'

/** Without case, punctuation and spaces. A title of symbols alone stays as it is. */
const plain = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '') || text.trim()

/** Models add what the record is, or its day: "Workout: Easy run (2026-03-04)". */
const withoutAdditions = (text: string) =>
  text
    .replace(/^\W*(?:planned\s+)?(?:workout|session|event|race|goal)\s*:/i, '')
    .replace(/\d{4}-\d{2}-\d{2}\W*$/, '')

/** The titles are what the athlete saw on the approval, so they must belong to the IDs. */
export function assertSameTitle(title: string, shown: string) {
  const stored = plain(title)
  if (stored === plain(shown) || (stored && stored === plain(withoutAdditions(shown)))) return
  throw createError({
    statusCode: 409,
    message: `This is "${title}", not "${shown}". Nothing was changed. Look up the right IDs, pass the titles as they are stored, and ask the athlete again.`
  })
}
