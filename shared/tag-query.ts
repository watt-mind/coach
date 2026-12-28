/**
 * Tags of a query parameter, joined by commas. A comma that belongs to a tag is written `\,` and a
 * backslash `\\`, so that a tag can also end with one.
 */
export function joinTagQuery(tags: string[] | null | undefined): string | undefined {
  return tags?.length ? tags.map((tag) => tag.replace(/[\\,]/g, '\\$&')).join(',') : undefined
}

/** A single backslash before anything else stands for itself, as clients that escape nothing send it. */
export function splitTagQuery(value: string): string[] {
  const tags = value.match(/(?:\\[\\,]|[^,])+/g) ?? []
  return tags.map((tag) => tag.replace(/\\([\\,])/g, '$1'))
}
