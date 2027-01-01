// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The first page of all starts the app, which takes real time
beforeAll(async () => (await mountSuspended(() => null)).unmount())
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** What the page has shown, one after the other. */
let drawn: string[] = []

function pageWith(load: () => Promise<unknown>) {
  return defineComponent({
    async setup() {
      const text = usePageState('greeting', () => '')
      const loading = usePageLoading('greeting-page')
      await usePageLoad('greeting-page', async () => {
        loading.value = true
        try {
          text.value = String(await load())
        } finally {
          loading.value = false
        }
      })
      return () => {
        drawn.push(loading.value ? 'loading' : text.value)
        return h('p')
      }
    }
  })
}

const later = (value: unknown, ms: number) =>
  new Promise((resolve) => setTimeout(() => resolve(value), ms))

/** Time passes, and what is due then gets drawn. */
async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(1)
}

/** Opens the page and leaves it after a while. */
async function visit(page: any, ms: number) {
  drawn = []
  const opening = mountSuspended(page)
  await pass(ms)
  const wrapper = await opening
  await pass(0)
  wrapper.unmount()
  return [...new Set(drawn)]
}

describe('usePageLoad', () => {
  it('opens the page together with an answer that is soon there', async () => {
    expect(
      await visit(
        pageWith(() => later('Hello', 100)),
        200
      )
    ).toEqual(['Hello'])
  })

  it('opens with its skeleton when the answer takes longer', async () => {
    expect(
      await visit(
        pageWith(() => later('Hello', 1000)),
        2000
      )
    ).toEqual(['loading', 'Hello'])
  })

  it('shows what it had at once on return, and then what is new', async () => {
    await visit(
      pageWith(() => later('Old', 0)),
      3000
    )
    expect(
      await visit(
        pageWith(() => later('New', 1000)),
        2000
      )
    ).toEqual(['Old', 'New'])
  })

  it('forgets everything with the account', async () => {
    await visit(
      pageWith(() => later('Mine', 0)),
      100
    )
    useNuxtApp().runWithContext(clearPageState)
    const shown = await visit(
      pageWith(() => later('Yours', 1000)),
      2000
    )
    expect(shown).toEqual(['loading', 'Yours'])
  })
})

describe('usePageData', () => {
  const page = (key: () => string, handler: () => Promise<unknown>) =>
    defineComponent({
      async setup() {
        const { data, pending, refresh } = await usePageData<any>(key, handler)
        return { data, pending, refresh }
      },
      template: '<p>{{ pending ? "loading" : data }}</p>'
    })

  it('keeps what is shown when a reload fails', async () => {
    const handler = vi.fn().mockResolvedValueOnce('Hello').mockRejectedValue(new Error('offline'))
    const wrapper = await mountSuspended(page(() => 'data-a', handler))
    await (wrapper.vm as any).refresh()
    await flushPromises()
    expect(handler).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toBe('Hello')
    wrapper.unmount()
  })

  it('keeps the shown answer until the one for another choice is there', async () => {
    const choice = ref('30')
    const handler = vi.fn(() => later(`${choice.value} days`, choice.value === '30' ? 0 : 500))
    const opening = mountSuspended(page(() => `data-b:${choice.value}`, handler))
    await pass(10)
    const wrapper = await opening
    expect(wrapper.text()).toBe('30 days')
    choice.value = '90'
    await pass(100)
    expect(wrapper.text()).toBe('30 days')
    await pass(500)
    expect(wrapper.text()).toBe('90 days')
    wrapper.unmount()
  })

  it('never passes it off as the answer for a choice that failed', async () => {
    const choice = ref('30')
    const handler = async () => {
      if (choice.value === '90') throw new Error('offline')
      return '30 days'
    }
    const opening = mountSuspended(page(() => `data-c:${choice.value}`, handler))
    await pass(10)
    const wrapper = await opening
    choice.value = '90'
    await pass(100)
    expect((wrapper.vm as any).data).toBeUndefined()
    wrapper.unmount()
  })

  describe('after the server had no answer', () => {
    const app = () => useNuxtApp() as any
    const before: Record<string, unknown> = {}

    /** Takes over a page that the server sent with an error in place of the data. */
    async function takeOver(key: string, handler: () => Promise<unknown>) {
      const shown: string[] = []
      const Page = defineComponent({
        setup() {
          const { data, pending, error, status } = usePageData<any>(key, handler)
          return () => {
            const text = pending.value ? 'loading' : error.value ? 'failed' : data.value
            shown.push(`${text} (${status.value})`)
            return h('p')
          }
        }
      })
      Object.assign(before, {
        isHydrating: app().isHydrating,
        serverRendered: app().payload.serverRendered
      })
      app().payload.serverRendered = true
      app().payload._errors[key] = { message: 'No answer in time' }
      app().isHydrating = true
      const opening = mountSuspended(Page)
      await pass(500)
      const wrapper = await opening
      wrapper.unmount()
      return shown
    }
    afterEach(() => {
      app().isHydrating = before.isHydrating
      app().payload.serverRendered = before.serverRendered
    })

    it('stays loading and asks again in the browser', async () => {
      const handler = vi.fn(() => later('Hello', 100))
      const shown = await takeOver('data-d', handler)
      expect(handler).toHaveBeenCalledTimes(1)
      expect([...new Set(shown)]).toEqual(['loading (pending)', 'Hello (success)'])
    })

    it('says so only when the browser has no answer either', async () => {
      const handler = vi.fn(async () => {
        await later('', 100)
        throw new Error('offline')
      })
      const shown = await takeOver('data-e', handler)
      expect(handler).toHaveBeenCalledTimes(1)
      expect([...new Set(shown)]).toEqual(['loading (pending)', 'failed (error)'])
    })
  })
})

it('waits for every part of a page before it reports the failed one', async () => {
  let isDone = false
  const slow = later('', 100).then(() => (isDone = true))
  const all = loadAll([Promise.reject(new Error('offline')), slow])
  const result = expect(all).rejects.toThrow('offline')
  await pass(100)
  await result
  expect(isDone).toBe(true)
})
