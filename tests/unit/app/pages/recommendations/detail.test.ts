// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import RecommendationDetailPage from '../../../../../app/pages/recommendations/[id].vue'

vi.mock('@tolgee/vue', async () => {
  const messages = (await import('../../../../../app/i18n/en/recommendations.json')).default
  const translate = (key: string) => (messages as Record<string, string>)[key] ?? key
  return { useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }) }
})

// `useAsyncData` caches per key (`recommendation-${id}`) across mounts in this
// environment, so each test uses its own route id to get a fresh fetch.
const routeId = ref('rec-1')

mockNuxtImport('useRoute', () => () => ({ params: { id: routeId.value } }))
const { toastAdd } = vi.hoisted(() => ({ toastAdd: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useFormat', () => () => ({
  formatDate: (d: unknown) => String(d ?? ''),
  formatShortDate: (d: unknown) => String(d ?? '')
}))

// Each test seeds this before mounting; the stubbed $fetch serves it as the
// `GET /api/recommendations/:id` response.
const recResponse = ref<any>(null)

function buildRec(overrides: Record<string, any> = {}) {
  return {
    id: routeId.value,
    title: 'Raise FTP with sweet-spot block',
    priority: 'high',
    sourceType: 'workout',
    metric: 'FTP',
    generatedAt: '2026-08-10T00:00:00.000Z',
    description: 'Threshold detected a new FTP value.',
    status: 'ACTIVE',
    isPinned: false,
    implementationGuide: null,
    llmUsageId: null,
    history: [],
    thresholdChange: null,
    ...overrides
  }
}

async function mountPage() {
  const wrapper = await mountSuspended(RecommendationDetailPage as any, {
    shallow: true,
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        UDashboardPanel: {
          template: '<div><slot name="header" /><slot name="body" /><slot /></div>'
        },
        UDashboardNavbar: {
          template:
            '<div><slot name="title" /><slot name="leading" /><slot name="right" /><slot /></div>'
        },
        // GlossaryText takes its content via the `text` prop, not a slot, so
        // render the prop explicitly to keep timeline assertions meaningful.
        GlossaryText: {
          template: '<span>{{ text }}</span>',
          props: ['text']
        }
      }
    }
  })

  await flushPromises()
  await nextTick()
  await nextTick()

  return wrapper
}

describe('Recommendation detail history rendering (CW-648)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    recResponse.value = null
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === `/api/recommendations/${routeId.value}`) {
        return recResponse.value
      }
      throw new Error(`Unhandled fetch in test: ${url}`)
    })
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders array history newest first', async () => {
    routeId.value = 'rec-array'
    recResponse.value = buildRec({
      history: [
        {
          date: '2026-08-01T00:00:00.000Z',
          reason: 'Initial version',
          title: 'Older title',
          description: 'Older description'
        },
        {
          date: '2026-08-09T00:00:00.000Z',
          reason: 'Threshold update',
          title: 'Newer title',
          description: 'Newer description'
        }
      ]
    })

    const wrapper = await mountPage()

    const text = wrapper.text()
    expect(text).toContain('Evolution history')
    expect(text).toContain('Previous version')
    expect(text).toContain('Older title')
    expect(text).toContain('Newer title')
    // Newest first: the stored array is reversed for display.
    expect(text.indexOf('Newer title')).toBeLessThan(text.indexOf('Older title'))
  })

  it('renders no timeline section without earlier versions', async () => {
    routeId.value = 'rec-empty'
    recResponse.value = buildRec()

    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Raise FTP with sweet-spot block')
    expect(wrapper.text()).not.toContain('Evolution history')
  })
})

describe('Recommendation completion (CW-1327)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows why a stale threshold was refused and keeps the recommendation open', async () => {
    const message = 'This threshold has changed'
    setActivePinia(createPinia())
    const fetchMock: any = vi.fn(async (_url: string, options?: { method?: string }) => {
      if (options?.method === 'PATCH') throw Object.assign(new Error('409'), { data: { message } })
      return recResponse.value
    })
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
    routeId.value = 'rec-stale'
    recResponse.value = buildRec()
    const wrapper = await mountPage()

    await (wrapper.vm as any).updateStatus('COMPLETED')

    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ color: 'error', description: message })
    )
    expect((wrapper.vm as any).rec.status).toBe('ACTIVE')
  })

  it('sends the displayed version and shows the new one when it changed (CW-1338)', async () => {
    setActivePinia(createPinia())
    const message = 'This recommendation was updated'
    const fetchMock: any = vi.fn(async (_url: string, options?: { method?: string }) => {
      if (options?.method === 'PATCH') {
        throw Object.assign(new Error('409'), { statusCode: 409, data: { message } })
      }
      return recResponse.value
    })
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
    routeId.value = 'rec-updated'
    recResponse.value = buildRec()
    const wrapper = await mountPage()
    recResponse.value = buildRec({
      title: 'Newer value',
      generatedAt: '2026-08-11T00:00:00.000Z'
    })

    await (wrapper.vm as any).updateStatus('COMPLETED')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/recommendations/rec-updated', {
      method: 'PATCH',
      body: { status: 'COMPLETED', generatedAt: '2026-08-10T00:00:00.000Z' }
    })
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ description: message }))
    expect(wrapper.text()).toContain('Newer value')
  })
})

describe('Recommendation guide polling (CW-1245)', () => {
  const fetchMock: any = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => recResponse.value)
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const open = async (id: string) => {
    routeId.value = id
    recResponse.value = buildRec()
    const wrapper = await mountPage()
    vi.useFakeTimers()
    fetchMock.mockClear()
    return wrapper
  }
  const polls = () => fetchMock.mock.calls.filter(([url]: [string]) => !url.endsWith('/guide'))

  it('keeps one timer and clears it when the page is left', async () => {
    const wrapper = await open('rec-poll')
    const { generateGuide } = wrapper.vm as any

    await generateGuide()
    await generateGuide()
    await vi.advanceTimersByTimeAsync(2000)
    expect(polls()).toHaveLength(1)

    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(polls()).toHaveLength(1)
  })

  it('does not start polling when the page is left before the request ends', async () => {
    const wrapper = await open('rec-left')

    const started = (wrapper.vm as any).generateGuide()
    wrapper.unmount()
    await started
    await vi.advanceTimersByTimeAsync(10_000)

    expect(polls()).toHaveLength(0)
  })

  describe('the end of its job', () => {
    const start = async (id: string, run: () => any) => {
      const wrapper = await open(id)
      toastAdd.mockClear()
      fetchMock.mockImplementation(async (url: string) => {
        if (url.endsWith('/guide')) return { jobId: 'job-1' }
        if (url === '/api/runs/job-1') return run()
        return recResponse.value
      })
      await (wrapper.vm as any).generateGuide()
      return wrapper
    }
    const titles = () => toastAdd.mock.calls.map(([toast]) => toast.title)

    it('waits for a guide that takes 90 seconds', async () => {
      let status = 'EXECUTING'
      const wrapper = await start('rec-slow', () => ({ status, output: { success: true } }))
      await vi.advanceTimersByTimeAsync(90_000)
      expect(titles()).toEqual(['Generating action plan'])

      status = 'COMPLETED'
      recResponse.value = buildRec({ implementationGuide: { key_actions: ['Ride'] } })
      await vi.advanceTimersByTimeAsync(4000)

      expect(titles()).toEqual(['Generating action plan', 'Action plan ready'])
      expect((wrapper.vm as any).generatingGuide).toBe(false)
    })

    it.each([
      ['failed', { status: 'FAILED' }, 'Action plan failed'],
      [
        'superseded',
        { status: 'COMPLETED', output: { success: false, reason: 'RECOMMENDATION_CHANGED' } },
        'Recommendation updated'
      ]
    ])('tells when it %s', async (name, run, title) => {
      await start(`rec-${name}`, () => run)
      await vi.advanceTimersByTimeAsync(4000)
      expect(titles()).toEqual(['Generating action plan', title])
    })

    it('reads the recommendation when the result of the job is gone', async () => {
      await start('rec-gone', () => {
        throw Object.assign(new Error('404'), { statusCode: 404 })
      })
      recResponse.value = buildRec({ implementationGuide: { key_actions: ['Ride'] } })
      await vi.advanceTimersByTimeAsync(2000)
      expect(titles()).toEqual(['Generating action plan', 'Action plan ready'])
    })
  })
})
