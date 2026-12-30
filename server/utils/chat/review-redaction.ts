const NOT_IN_WORD = '(?<![\\p{L}\\p{N}])'

const MASKS: Array<[RegExp, string]> = [
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, '[email]'],
  [/\b(?:https?:\/\/|www\.)\S+/gi, '[link]'],
  // strava.com/athletes/1, without https
  [/(?<![\p{L}\p{N}.-])(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S+/giu, '[link]'],
  [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[id]'],
  [/-?\d{1,3}\.\d{4,}\s*[,;/ ]\s*-?\d{1,3}\.\d{4,}/g, '[place]'],
  [/(?<![\p{L}\p{N}])@[\p{L}\p{N}_.]{3,}/gu, '[account]'],
  [/(?<![\p{L}\p{N}])\+\d[\d\s().-]{7,}\d/gu, '[phone]'],
  // Starts with 0, but isn't a date such as 07/01/2027 08:30
  [
    /(?<![\p{L}\p{N}])(?!\d{2}[./-]\d{2}[./-](?:\d{4}(?!\d)|\d{2}(?![./-]?\d)))0\d(?:[\s./-]?\d){7,}(?!\d)/gu,
    '[phone]'
  ],
  // (555) 123-4567 and 30 123 4567
  [/(?<![\p{L}\p{N}])\(?\d{2,3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)/gu, '[phone]'],
  [/\b(?:i\d{5,}|\d{7,})\b/g, '[id]'],
  [/(?<=\bid\b\D{0,4})\d{4,}/gi, '[id]']
]

/** Letters that stay whole when accents are removed. */
const PLAIN: Record<string, string> = {
  ł: 'l',
  ø: 'o',
  đ: 'd',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ı: 'i',
  '’': "'",
  '‘': "'",
  ʼ: "'"
}
const EAST_ASIAN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー々]+$/u
/** Hungarian words that start with the surname Nagy ("big"). */
const NOT_NAMES = /^nagy(?:on|obb)/

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Lower case without accents, so "Laszlo" finds "László", and where each character came from. */
function fold(text: string) {
  let folded = ''
  const origin: number[] = []
  let index = 0
  for (const char of text) {
    const lower = char.toLowerCase()
    const plain =
      PLAIN[lower] ?? (EAST_ASIAN.test(char) ? char : lower.normalize('NFD').replace(/\p{M}/gu, ''))
    folded += plain
    for (let i = 0; i < plain.length; i++) origin.push(index)
    index += char.length
  }
  origin.push(text.length)
  return { folded, origin }
}

/** The names and account details of a person, whole and in parts, longest first. */
export function personalTerms(values: Array<string | null | undefined>) {
  const terms = new Set<string>()
  for (const value of values) {
    const whole = value?.normalize('NFC').trim()
    if (!whole) continue
    const local = whole.includes('@') ? whole.slice(0, whole.indexOf('@')) : whole
    const parts = local.split(/[\s._+-]+/).filter(Boolean)
    const candidates = [whole, local, ...parts]
    if (parts.length > 1) candidates.push(parts.join(''), [...parts].reverse().join(''))
    for (const part of [...candidates]) {
      const letters = [...part]
      // 山田太郎 is also 山田 and 太郎, 김민수 is also 민수
      if (letters.length > 2 && letters.length < 7 && EAST_ASIAN.test(part)) {
        for (const piece of [letters.slice(0, 2), letters.slice(-2), letters.slice(1)]) {
          candidates.push(piece.join(''))
        }
      }
      if (/['’‘ʼ]/.test(part)) candidates.push(part.replace(/['’‘ʼ]/g, ''))
    }
    for (const part of candidates) {
      if (part.length < 2 || /^[\d\p{P}]+$/u.test(part)) continue
      terms.add(part)
      // Müller is also written Mueller
      const spelled = part.replace(/[äöü]/giu, (c) => `${c.normalize('NFD')[0]}e`)
      terms.add(spelled)
    }
  }
  return [...terms].sort((a, b) => b.length - a.length)
}

function maskTerm(text: string, term: string) {
  const isLatin = /^[\p{Script=Latin}\p{N}\p{P}\s]+$/u.test(term)
  if (isLatin && term.length < 3) {
    // "Jo" is a name, "jo" is part of ordinary text
    if (!/^\p{Lu}/u.test(term)) return text
    return text.replace(
      new RegExp(`${NOT_IN_WORD}${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'gu'),
      '[name]'
    )
  }
  if (EAST_ASIAN.test(term)) {
    return text.replace(new RegExp([...term].map(escapeRegExp).join('\\s*'), 'gu'), '[name]')
  }
  const name = fold(term).folded
  const isSpaced = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u.test(name)
  // Endings such as "Annas", "Annaval" and "Анной" belong to the name.
  const vowel = name.length > 3 ? name.match(/[aeiouyаеиоуыэюяьй]$/u)?.[0] : undefined
  const body = vowel
    ? `${escapeRegExp(name.slice(0, -1))}[aeioаеиоуыюяьй${vowel}]`
    : escapeRegExp(name)
  const pattern = isSpaced ? `${NOT_IN_WORD}${body}(?:['’]?\\p{L}{1,3})?(?![\\p{L}\\p{N}])` : body

  const { folded, origin } = fold(text)
  let result = ''
  let end = 0
  for (const match of folded.matchAll(new RegExp(pattern, 'gu'))) {
    if (NOT_NAMES.test(match[0])) continue
    // Tim, but not "times"
    const hasEnding = isLatin && match[0].length > name.length
    if (hasEnding && name.length < 5 && !/\p{Lu}/u.test(text[origin[match.index]!]!)) continue
    result += `${text.slice(end, origin[match.index])}[name]`
    end = origin[match.index + match[0].length]!
  }
  return result + text.slice(end)
}

/** Removes what names a person. Names that only the text mentions, such as a friend's, stay. */
export function redactPersonalData(text: string, terms: string[]) {
  let result = text.normalize('NFC')
  for (const [pattern, mask] of MASKS) result = result.replace(pattern, mask)
  for (const term of terms) result = maskTerm(result, term)
  return result
}
