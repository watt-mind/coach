const MASKS: Array<[RegExp, string]> = [
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, '[email]'],
  [/\b(?:https?:\/\/|www\.)\S+/gi, '[link]'],
  [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[id]'],
  [/-?\d{1,3}\.\d{4,}\s*[,;/ ]\s*-?\d{1,3}\.\d{4,}/g, '[place]'],
  [/(?<![\p{L}\p{N}])@[\p{L}\p{N}_.]{3,}/gu, '[account]'],
  [/(?<![\p{L}\p{N}])\+\d[\d\s().-]{7,}\d/gu, '[phone]'],
  [/(?<![\p{L}\p{N}])0\d(?:[\s./-]?\d){7,}(?!\d)/gu, '[phone]'],
  [/\b(?:i\d{5,}|\d{9,})\b/g, '[id]']
]

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The names and account details of a person, whole and in parts, longest first. */
export function personalTerms(values: Array<string | null | undefined>) {
  const terms = new Set<string>()
  for (const value of values) {
    const whole = value?.trim()
    if (!whole) continue
    const local = whole.includes('@') ? whole.slice(0, whole.indexOf('@')) : whole
    for (const part of [whole, local, ...local.split(/[\s._+-]+/)]) {
      const isLatin = /^[\p{Script=Latin}\p{N}\p{P}\s]+$/u.test(part)
      if (part.length >= (isLatin ? 3 : 2) && !/^\d+$/.test(part)) terms.add(part)
    }
  }
  return [...terms].sort((a, b) => b.length - a.length)
}

/** Removes what names a person. Names that only the text mentions, such as a friend's, stay. */
export function redactPersonalData(text: string, terms: string[]) {
  let result = text
  for (const [pattern, mask] of MASKS) result = result.replace(pattern, mask)
  for (const term of terms) {
    const isSpaced = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u.test(term)
    // Endings such as "Annas" and "Laszlonak" belong to the name.
    const pattern = isSpaced
      ? `(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?:['’]?\\p{L}{1,3})?(?![\\p{L}\\p{N}])`
      : escapeRegExp(term)
    result = result.replace(new RegExp(pattern, 'giu'), '[name]')
  }
  return result
}
