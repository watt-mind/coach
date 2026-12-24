type Translate = (key: string) => string

/** Display labels for public plan values. The raw value stays in the model and the URL. */
export function publicPlanLabel(translate: Translate, group: string, value?: string | null) {
  if (!value) return ''
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const key = `public_${group}_${slug}`
  const label = translate(key)
  return !label || label === key ? value : label
}
