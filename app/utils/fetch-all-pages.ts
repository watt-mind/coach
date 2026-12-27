const MAX_ATTEMPTS = 3

/**
 * Request offset-based pages until a short one, keeping the first copy of each id. Each page starts
 * with the last row of the one before it: finding another row there means that rows were added or
 * removed meanwhile, so that some were skipped or are gone, and the loading starts again. A history
 * that keeps changing is returned as the last attempt read it.
 */
export async function fetchAllPages<T extends { id: string }>(
  fetchPage: (offset: number, limit: number) => Promise<T[]>,
  pageSize = 1000
): Promise<T[]> {
  for (let attempt = 1; ; attempt++) {
    const items = new Map<string, T>()
    let lastId: string | undefined
    let shifted = false

    for (let offset = 0; ; offset += pageSize - 1) {
      const page = await fetchPage(offset, pageSize)
      const sizeBefore = items.size
      for (const item of page) {
        if (!items.has(item.id)) items.set(item.id, item)
      }
      // A full page with nothing new means offset is being ignored; stop rather than loop.
      if (page.length === pageSize && items.size === sizeBefore) break
      if (offset > 0 && page[0]?.id !== lastId) {
        shifted = true
        if (attempt < MAX_ATTEMPTS) break
      }
      if (page.length < pageSize) break
      lastId = page[page.length - 1]!.id
    }

    if (!shifted || attempt === MAX_ATTEMPTS) return Array.from(items.values())
  }
}
