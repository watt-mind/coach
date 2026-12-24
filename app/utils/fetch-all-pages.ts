/**
 * Request offset-based pages until a short one, keeping the first copy of each id
 * (rows can repeat across pages when the server's ordering ties).
 */
export async function fetchAllPages<T extends { id: string }>(
  fetchPage: (offset: number, limit: number) => Promise<T[]>,
  pageSize = 1000
): Promise<T[]> {
  const items = new Map<string, T>()

  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(offset, pageSize)
    const sizeBefore = items.size
    for (const item of page) {
      if (!items.has(item.id)) items.set(item.id, item)
    }
    // A full page with nothing new means offset is being ignored; stop rather than loop.
    if (page.length < pageSize || items.size === sizeBefore) break
  }

  return Array.from(items.values())
}
