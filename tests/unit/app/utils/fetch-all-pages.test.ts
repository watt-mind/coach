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
      [999, 1000]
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

  it('starts again when a row is deleted while the pages load', async () => {
    let all = rows(2500)
    const fetchPage = vi.fn(async (offset: number, limit: number) => {
      const page = all.slice(offset, offset + limit)
      // The newest one goes after the first page has arrived
      if (fetchPage.mock.calls.length === 1) all = all.slice(1)
      return page
    })

    expect(await fetchAllPages(fetchPage)).toEqual(all)
  })

  it('gives up after three attempts, without repeating an id', async () => {
    let calls = 0
    // Every request finds one more row at the top
    const fetchPage = vi.fn(async (offset: number, limit: number) => {
      const added = calls++
      return Array.from({ length: added + 5 }, (_, i) => ({ id: `w${i - added}` })).slice(
        offset,
        offset + limit
      )
    })

    const result = await fetchAllPages(fetchPage, 3)

    expect(new Set(result.map((w) => w.id)).size).toBe(result.length)
    expect(fetchPage.mock.calls.filter(([offset]) => offset === 0)).toHaveLength(3)
  })

  it('stops if the server keeps returning the same full page', async () => {
    const fetchPage = vi.fn(async () => rows(2))

    expect(await fetchAllPages(fetchPage, 2)).toHaveLength(2)
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })
})
