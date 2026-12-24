import { Marked } from 'marked'

export function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sanitizePublicUrl(value: string, protocols = ['http:', 'https:']) {
  if (!value) return null
  if (value.startsWith('/')) return value

  try {
    const url = new URL(value)
    if (protocols.includes(url.protocol)) {
      return url.toString()
    }
  } catch {
    return null
  }

  return null
}

const titleAttribute = (title?: string | null) => (title ? ` title="${escapeHtml(title)}"` : '')

// Markdown only: HTML in the text is no syntax here and shows as it was typed.
const markdown = new Marked({
  tokenizer: { html: () => undefined, tag: () => undefined },
  renderer: {
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens)
      const url = sanitizePublicUrl(href, ['http:', 'https:', 'mailto:'])
      if (!url) return text
      return `<a href="${escapeHtml(url)}"${titleAttribute(title)} rel="noopener noreferrer">${text}</a>`
    },
    image({ href, title, text }) {
      const url = sanitizePublicUrl(href)
      if (!url) return ''
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${titleAttribute(title)} loading="lazy" decoding="async" />`
    }
  }
})

function render(value: string | null | undefined, parse: (value: string) => unknown) {
  if (!value) return ''
  try {
    return parse(value) as string
  } catch {
    // Thousands of nested quotes are too deep for the parser.
    return escapeHtml(value)
  }
}

/** Markdown that anybody may have written, as HTML for `v-html`. */
export function renderSafeMarkdown(value?: string | null) {
  return render(value, (text) => markdown.parse(text))
}

export function renderSafeInlineMarkdown(value?: string | null) {
  return render(value, (text) => markdown.parseInline(text))
}
