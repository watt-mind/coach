import { describe, expect, it, vi } from 'vitest'
import { fetchAllPages } from '../../../../app/utils/fetch-all-pages'

const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `w${i}` }))
const pager = (all: { id: string }[]) =>
  vi.fn(async (offset: number, limit: number) => all.slice(offset, offset + limit))

describe('fetchAllPages', () => {
  it('collects several pages in order', async () => {
    const all = rows(1200)
    const fetchPage = pager(all)

    expect(await fetchAllPages(fetchPage)).toEqual(all)
    expect(fetchPage.mock.calls).toEqual([
      [0, 1000],
      [1000, 1000]
    ])
  })

  it('makes one request when the first page is short', async () => {
    const fetchPage = pager(rows(999))

    expect(await fetchAllPages(fetchPage)).toHaveLength(999)
    expect(fetchPage).toHaveBeenCalledTimes(1)
  })

  it('stops on the empty page after an exact multiple of the page size', async () => {
    const fetchPage = pager(rows(2000))

    expect(await fetchAllPages(fetchPage)).toHaveLength(2000)
    expect(fetchPage).toHaveBeenCalledTimes(3)
  })

  it('drops ids repeated across pages', async () => {
    const pages = [[{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }], []]
    const fetchPage = vi.fn(async (offset: number) => pages[offset / 2]!)

    const result = await fetchAllPages(fetchPage, 2)

    expect(result.map((w) => w.id)).toEqual(['a', 'b', 'c'])
  })

  it('stops if the server keeps returning the same full page', async () => {
    const fetchPage = vi.fn(async () => rows(2))

    expect(await fetchAllPages(fetchPage, 2)).toHaveLength(2)
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })
})
