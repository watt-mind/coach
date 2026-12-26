/**
 * Plain, translated words for the checks a form schema has no message of its own for, in place of
 * zod's "Too small: expected number to be >=0". Texts are in `common`.
 */
type Translate = (key: string, params?: Record<string, string | number>) => string

interface Issue {
  code?: string
  input?: unknown
  expected?: string
  format?: string
  origin?: string
  minimum?: number | bigint
  maximum?: number | bigint
  inclusive?: boolean
}

function messageKey(issue: Issue): [string, Record<string, number>?] {
  if (issue.code === 'too_small' || issue.code === 'too_big') {
    const isMin = issue.code === 'too_small'
    const limit = Number(isMin ? issue.minimum : issue.maximum)
    const params = { limit }
    if (issue.origin === 'string') {
      if (isMin && limit === 1) return ['validation_required']
      return [isMin ? 'validation_min_length' : 'validation_max_length', params]
    }
    if (issue.origin === 'array' || issue.origin === 'set') {
      return [isMin ? 'validation_min_items' : 'validation_max_items', params]
    }
    if (issue.origin === 'number' || issue.origin === 'int' || issue.origin === 'bigint') {
      if (issue.inclusive === false) {
        return [isMin ? 'validation_more_than' : 'validation_less_than', params]
      }
      return [isMin ? 'validation_min' : 'validation_max', params]
    }
    return ['validation_value']
  }
  if (issue.code === 'invalid_type') {
    if (issue.input === undefined || issue.input === null || issue.input === '') {
      return ['validation_required']
    }
    return [issue.expected === 'number' ? 'validation_number' : 'validation_value']
  }
  if (issue.code === 'invalid_format') {
    if (issue.format === 'email') return ['validation_email']
    if (issue.format === 'url') return ['validation_url']
  }
  return ['validation_value']
}

/** `undefined` leaves zod's own message, when the text is not loaded. */
export function zodMessage(issue: Issue, t: Translate): string | undefined {
  const [key, params] = messageKey(issue)
  const text = t(key, params)
  return text && text !== key ? text : undefined
}

/** Messages zod writes itself. A server that passes one on gave the reader no reason. */
const GENERIC_ZOD_MESSAGE =
  /^(Required|Invalid input(: expected .+)?|Expected .+, received .+|Too (small|big): expected .+|(String|Number|Array) must (contain|be) .+|Invalid (url|URL|uuid|UUID|email|email address|datetime|ISO datetime)|Invalid (enum value|literal value|option|discriminator value)\b.*)$/

export const isGenericZodMessage = (message: string) => GENERIC_ZOD_MESSAGE.test(message)
