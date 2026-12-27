/** Tags of a query parameter, joined by commas. A comma that belongs to a tag is written `\\,`. */
export function joinTagQuery(tags: string[] | null | undefined): string | undefined {
  return tags?.length ? tags.map((tag) => tag.replaceAll(',', '\\,')).join(',') : undefined
}

export function splitTagQuery(value: string): string[] {
  return value.split(/(?<!\\),/).map((tag) => tag.replaceAll('\\,', ','))
}
