type Page = { after?: string; take: number; orderBy: { id: 'asc' } }

export async function* pagesById<T extends { id: string }>(
  fetchPage: (page: Page) => Promise<T[]>,
  limit = Infinity
) {
  let after: string | undefined
  while (limit > 0) {
    const take = Math.min(500, limit)
    const rows = await fetchPage({ after, take, orderBy: { id: 'asc' } })
    if (!rows.length) return
    yield rows
    if (rows.length < take) return
    after = rows[rows.length - 1]!.id
    limit -= rows.length
  }
}
