const SAFE_HTTP_PROTOCOLS = new Set(['http:', 'https:'])
const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

function parseUrlWithProtocols(value: unknown, protocols: Set<string>): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (!protocols.has(parsed.protocol)) return null
    if (parsed.protocol === 'mailto:') {
      const address = trimmed.slice('mailto:'.length).trim()
      if (!address) return null
    }
    return trimmed
  } catch {
    return null
  }
}

/** Allows http:, https:, and mailto: URLs where links are typed. */
export function isSafeLinkUrl(value: unknown): boolean {
  return parseUrlWithProtocols(value, SAFE_LINK_PROTOCOLS) !== null
}

/** Allows http: and https: URLs (for images and media). */
export function isSafeHttpUrl(value: unknown): boolean {
  return parseUrlWithProtocols(value, SAFE_HTTP_PROTOCOLS) !== null
}

export function toSafeLinkUrl(value: unknown): string | null {
  return parseUrlWithProtocols(value, SAFE_LINK_PROTOCOLS)
}

export function toSafeHttpUrl(value: unknown): string | null {
  return parseUrlWithProtocols(value, SAFE_HTTP_PROTOCOLS)
}
