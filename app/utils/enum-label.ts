/** Readable text for a stored value that has no translation: `IN_PROGRESS` becomes `In progress`. */
export function enumLabel(value: string | null | undefined): string {
  if (!value) return ''
  const words = value.replaceAll('_', ' ').toLowerCase()
  return upperFirst(words)
}

/** Capitalizes only the first letter; the rest stays as written. */
export function upperFirst(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}
