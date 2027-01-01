// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServerReads } from '../../../../app/utils/server-reads'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const after = (ms: number, value: unknown = 'answer') =>
  new Promise((resolve) => setTimeout(() => resolve(value), ms))

describe('createServerReads', () => {
  it('gives all reads of a page one second together, also when the API ignores an abort', async () => {
    const reads = createServerReads((url) => after(Number(url)))
    const start = Date.now()
    const page = (async () => {
      await reads.read('600')
      await reads.read('5000')
    })()
    const outcome = page.catch((error) => [error.message, Date.now() - start])
    await vi.advanceTimersByTimeAsync(1000)
    expect(await outcome).toEqual(['No answer in time from 5000', 1000])
    // Nothing starts any more afterwards
    await expect(Promise.all([reads.read('1'), vi.runAllTimersAsync()])).rejects.toThrow('in time')
  })

  it('asks nothing any more once the time is up, until the page starts its own', async () => {
    const asked: string[] = []
    const reads = createServerReads((url) => {
      asked.push(url)
      return after(10, url)
    })
    void reads.read('frame')
    await vi.advanceTimersByTimeAsync(1500)
    await expect(reads.read('late')).rejects.toThrow('No answer in time from late')
    expect(asked).toEqual(['frame'])

    reads.restart()
    const page = reads.read('page')
    await vi.advanceTimersByTimeAsync(10)
    expect(await page).toBe('page')
  })

  it('runs a few at a time, and a late one keeps its place', async () => {
    let running = 0
    let most = 0
    const asked: string[] = []
    const reads = createServerReads(
      async (url) => {
        asked.push(url)
        most = Math.max(most, ++running)
        await after(url === 'slow' ? 5000 : 10)
        running--
        return url
      },
      { atOnce: 2 }
    )
    const urls = ['slow', 'slow', 'a', 'b']
    const all = Promise.allSettled(urls.map((url) => reads.read(url)))
    await vi.advanceTimersByTimeAsync(1000)
    expect((await all).map(({ status }) => status)).toEqual(Array(4).fill('rejected'))
    await vi.runAllTimersAsync()
    expect(asked).toEqual(['slow', 'slow'])
    expect(most).toBe(2)
  })

  it('answers in order when everything is fast', async () => {
    const reads = createServerReads((url) => after(10, url), { atOnce: 2 })
    const all = Promise.all(['a', 'b', 'c', 'd', 'e'].map((url) => reads.read(url)))
    await vi.advanceTimersByTimeAsync(30)
    expect(await all).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it.each([
    ['a slow part', () => after(5000), false],
    ['a broken part', () => Promise.reject({ statusCode: 500 }), false],
    ['a part that does not exist', () => Promise.reject({ statusCode: 404 }), true],
    ['every answer', () => after(1), true]
  ])('notices %s that the page goes on without', async (_, request, isComplete) => {
    const reads = createServerReads(request)
    const result = reads.isComplete(() => reads.read('/api/extra').catch(() => null))
    await vi.advanceTimersByTimeAsync(1000)
    expect(await result).toBe(isComplete)
  })
})
