/**
 * Local enforcement of `maxLength` in LLM output schemas. The provider drops the keyword from
 * the request, so the model only sees the length named in `description`. An overlong string is
 * shortened here instead of failing, so the paid response is kept.
 */

/**
 * A schema's `maxLength` is the length the model is asked for. Text is only shortened beyond this
 * multiple of it, so an answer that runs a little long stays whole.
 */
export const LLM_TEXT_LIMIT_HEADROOM = 2

/** Markdown links and bare URLs: a cut must not fall inside one. */
const LINK_RE = /!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)|https?:\/\/\S+/g

/** A complete italic span. The first group is its marker. */
const ITALIC_RE = /(?<![\p{L}\p{N}*_])([*_])(?![\s*_])[^*_\n]*(?<![\s*_])\1(?![\p{L}\p{N}*_])/gu

/** Sentence ends. A Latin full stop counts only if the next word does not start in lower case. */
const SENTENCE_END_RE = /[.!?…](?=\s+[^\s\p{Ll}])|[。！？]/gu

function lastBoundary(text: string, pattern: RegExp) {
  let end = -1
  for (const match of text.matchAll(pattern)) end = match.index + match[0].length
  return end
}

/** Shorten to at most `limit` characters at a sentence boundary, else a word boundary. */
export function shortenText(text: string, limit: number): string {
  if (text.length <= limit) return text

  // One character is kept free for the ellipsis.
  const max = Math.max(limit - 1, 1)
  // The extra character shows whether the text at the limit ends a word or sentence.
  const window = text.slice(0, max + 1)
  const sentenceEnd = lastBoundary(window, SENTENCE_END_RE)

  let cut: number
  let ellipsis = ''
  if (sentenceEnd >= max / 2 && sentenceEnd <= max) {
    cut = sentenceEnd
  } else {
    const wordEnd = lastBoundary(window, /\s/g) - 1
    cut = wordEnd >= max / 2 ? wordEnd : max
    ellipsis = '…'
  }

  for (const link of text.matchAll(LINK_RE)) {
    if (link.index >= cut) break
    if (cut >= link.index + link[0].length) continue
    // A link that opens the text cannot be left out: keep its label only.
    const before = text.slice(0, link.index)
    if (/^[*_`\s]*$/.test(before)) {
      return shortenText(before + (link[1] ?? '') + text.slice(link.index + link[0].length), limit)
    }
    cut = link.index
    ellipsis = '…'
  }

  // Nor half of a `**` marker.
  while (text[cut - 1] === '*' && text[cut] === '*') cut--

  let result = text.slice(0, cut)
  // Do not leave an emphasis or code marker open. Only the marker goes, not the text after it.
  for (const italic of text.matchAll(ITALIC_RE)) {
    if (italic.index < cut && cut < italic.index + italic[0].length) {
      result = result.slice(0, italic.index) + result.slice(italic.index + 1)
    }
  }
  for (const marker of ['**', '`']) {
    if ((result.split(marker).length - 1) % 2) {
      const open = result.lastIndexOf(marker)
      result = result.slice(0, open) + result.slice(open + marker.length)
    }
  }
  // Nor half of a surrogate pair.
  result = result.replace(/[\uD800-\uDBFF]$/, '').trimEnd()

  return result + ellipsis
}

/**
 * Return `value` with every free-text string that runs far past its schema's `maxLength`
 * shortened. Enums, constants, formatted and patterned strings are left as they are.
 */
export function enforceSchemaTextLimits<T>(
  value: T,
  schema: any
): { value: T; shortened: { path: string; from: number; to: number }[] } {
  const shortened: { path: string; from: number; to: number }[] = []

  const walk = (node: any, nodeSchema: any, path: string): any => {
    if (!nodeSchema) return node

    if (typeof node === 'string') {
      const { maxLength, enum: options, const: constant, format, pattern } = nodeSchema
      if (typeof maxLength !== 'number' || options || constant || format || pattern) return node

      const result = shortenText(node, maxLength * LLM_TEXT_LIMIT_HEADROOM)
      if (result !== node) shortened.push({ path, from: node.length, to: result.length })
      return result
    }

    if (Array.isArray(node)) {
      return node.map((item, index) => walk(item, nodeSchema.items, `${path}[${index}]`))
    }

    if (node && typeof node === 'object') {
      return Object.fromEntries(
        Object.entries(node).map(([key, child]) => [
          key,
          walk(child, nodeSchema.properties?.[key], path ? `${path}.${key}` : key)
        ])
      )
    }

    return node
  }

  return { value: walk(value, schema, '') as T, shortened }
}
