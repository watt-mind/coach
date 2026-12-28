// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WellnessModal from '../../../../app/components/WellnessModal.vue'

const completed = vi.hoisted(() => new Map<string, (run?: unknown) => Promise<void>>())
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (task: string, handler: (run?: unknown) => Promise<void>) =>
    completed.set(task, handler),
  onTaskFailed: vi.fn()
}))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const openWith = async (
  wellness: Record<string, unknown>,
  trend: unknown[] = [],
  initiallyOpen = false
) => {
  // The analysis request never settles, which keeps the modal in its analyzing state
  const fetchMock = vi.fn((url: string, options?: { method?: string; body?: object }) => {
    if (options?.method === 'PATCH') {
      return Promise.resolve({ success: true, wellness: { ...wellness, ...options.body } })
    }
    if (url === '/api/wellness/analyze') return new Promise(() => {})
    if (url.includes('/trend')) return Promise.resolve(trend)
    if (url.includes('/definitions')) return Promise.resolve([])
    return Promise.resolve(url.startsWith('/api/wellness/') ? { ...wellness } : {})
  })
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WellnessModal, {
    props: { open: initiallyOpen, date: new Date('2026-01-02T00:00:00Z') },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
    }
  })
  await wrapper.setProps({ open: true })
  await vi.waitFor(() => expect(wrapper.text()).toContain('wellness_modal_insights'))
  const card = () =>
    wrapper
      .findAll('button')
      .find((button) => /wellness_modal_analyze|wellness_modal_analyzing/.test(button.text()))
  return { wrapper, card, fetchMock }
}

describe('WellnessModal empty-state analysis card', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads the selected day on a lazy first mount', async () => {
    const { fetchMock } = await openWith({ id: 'day' }, [], true)
    expect(fetchMock).toHaveBeenCalledWith('/api/wellness/2026-01-02')
  })

  it('shows a spinner and analyzing text while the analysis runs', async () => {
    const { card } = await openWith({ id: 'wellness-1' })
    expect(card()!.find('.animate-spin').exists()).toBe(false)

    await card()!.trigger('click')

    expect(card()!.text()).toContain('wellness_modal_analyzing')
    expect(card()!.find('.animate-spin').exists()).toBe(true)
    expect(card()!.attributes('disabled')).toBeDefined()
  })

  it('does not offer the card without a wellness record id', async () => {
    const { card } = await openWith({ hrv: 60 })

    expect(card()).toBeUndefined()
  })
})

describe('WellnessModal logs', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('notifies the page once after the save succeeds and never on failure', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'day', mood: 7 })
    const vm = wrapper.vm as any
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await vm.saveWellness()
    expect(wrapper.emitted('saved')).toBeUndefined()
    await vm.saveWellness()
    expect(wrapper.emitted('saved')).toEqual([[]])
  })

  it('saves only what the athlete changed, more than once', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: 7 })
    const save = async (note: string) => {
      await wrapper.find('textarea').setValue(note)
      await wrapper
        .findAll('button')
        .find((button) => button.text().includes('wellness_modal_save_logs'))!
        .trigger('click')
    }
    const saved = () =>
      fetchMock.mock.calls.flatMap(([, options]) =>
        options?.method === 'PATCH' ? [options.body] : []
      )

    await save('Slept badly')
    await vi.waitFor(() => expect(saved()).toEqual([{ comments: 'Slept badly' }]))
    await save('Slept well')
    await vi.waitFor(() => expect(saved()[1]).toEqual({ comments: 'Slept well' }))
  })
})

describe('WellnessModal scores in the middle (CW-1301)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('saves a 5 that the athlete clicked on an empty score only', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: null, stress: 5 })
    const saveButton = () =>
      wrapper
        .findAll('button')
        .find((button) => button.text().includes('wellness_modal_save_logs'))!
    const sliders = wrapper.findAll('[role="slider"]')
    expect(sliders).toHaveLength(4)
    expect(saveButton().attributes('disabled')).toBeDefined()

    await sliders[1]!.trigger('pointerup')
    expect(saveButton().attributes('disabled')).toBeDefined()

    await sliders[0]!.trigger('pointerup')
    await saveButton().trigger('click')
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/wellness/wellness-1',
        expect.objectContaining({ body: { mood: 5 } })
      )
    )
  })

  it('saves a 5 that the athlete came back to with the keyboard', async () => {
    const { wrapper } = await openWith({ id: 'wellness-1', mood: null })
    const slider = wrapper.findAll('[role="slider"]')[0]!
    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect((wrapper.vm as any).changedValues).toEqual({ mood: 6 })
    await slider.trigger('keydown', { key: 'ArrowLeft' })
    expect((wrapper.vm as any).changedValues).toEqual({ mood: 5 })
  })
})

describe('WellnessModal reload after an analysis (CW-1343)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps unsaved edits and does not save old values over newer ones', async () => {
    const stored = { id: 'wellness-1', mood: 4, fatigue: 3, customMetrics: { a: 1, b: 1 } }
    const { wrapper, fetchMock } = await openWith(stored)
    await wrapper.find('textarea').setValue('Slept badly')
    ;(wrapper.vm as any).localWellness.customMetrics.a = 2
    // The record changed elsewhere in the meantime
    Object.assign(stored, { mood: 9, customMetrics: { a: 1, b: 5 } })

    await completed.get('analyze-wellness')!({})
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('wellness_modal_save_logs'))!
      .trigger('click')

    expect(wrapper.find('textarea').element.value).toBe('Slept badly')
    const patch = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH')!
    // Only the edited metric is sent, so the server keeps what is stored for the other one
    expect(patch[1]!.body).toEqual({ comments: 'Slept badly', customMetrics: { a: 2 } })
  })

  /** Answers the requests for a day only when the test says so. */
  const holdDays = (fetchMock: any) => {
    const answers: { url: string; resolve: (value: unknown) => void }[] = []
    const normal = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation((url: string, options?: any) =>
      !options && /^\/api\/wellness\/\d/.test(url)
        ? new Promise((resolve) => answers.push({ url, resolve }))
        : normal(url, options)
    )
    return answers
  }

  it('keeps what was saved while an older answer was on its way', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: 7 })
    const modal = wrapper.vm as any
    const answers = holdDays(fetchMock)

    const reload = completed.get('analyze-wellness')!({})
    modal.localWellness.comments = 'Slept badly'
    await modal.saveWellness()
    answers[0]!.resolve({ id: 'wellness-1', mood: 7 })
    await flushPromises()

    expect(modal.localWellness.comments).toBe('Slept badly')
    answers[1]!.resolve({ id: 'wellness-1', mood: 7, comments: 'Slept badly' })
    await reload
    expect(modal.localWellness.comments).toBe('Slept badly')
    expect(modal.hasChanges).toBe(false)
  })

  it('does not fill another day with a late answer or its edits', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: 7 })
    const modal = wrapper.vm as any
    const answers = holdDays(fetchMock)
    modal.localWellness.comments = 'Of the first day'

    const reload = completed.get('analyze-wellness')!({})
    await wrapper.setProps({ date: new Date('2026-01-03T00:00:00Z') })
    expect(answers.map(({ url }) => url.slice(-2))).toEqual(['02', '03'])
    answers[1]!.resolve({ id: 'wellness-2', mood: 3 })
    await flushPromises()
    answers[0]!.resolve({ id: 'wellness-1', mood: 7 })
    await reload

    expect(modal.wellnessData.id).toBe('wellness-2')
    expect(modal.localWellness).toMatchObject({ mood: 3, comments: '' })
  })

  it('shows the form only with the last answer when day and dialog open together (CW-1344)', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: 7 })
    const modal = wrapper.vm as any
    await wrapper.setProps({ open: false })
    const answers = holdDays(fetchMock)

    await wrapper.setProps({ open: true, date: new Date('2026-01-03T00:00:00Z') })
    expect(answers).toHaveLength(2)
    answers[0]!.resolve({ id: 'wellness-2', mood: 3 })
    await flushPromises()
    expect(modal.loading).toBe(true)
    answers[1]!.resolve({ id: 'wellness-2', mood: 3 })
    await flushPromises()
    expect(modal.loading).toBe(false)
  })

  it('discards the edits when the day is opened again during a reload', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: 7 })
    const modal = wrapper.vm as any
    const answers = holdDays(fetchMock)
    modal.localWellness.comments = 'Not saved'

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    const reload = completed.get('analyze-wellness')!({})
    answers.forEach(({ resolve }) => resolve({ id: 'wellness-1', mood: 7 }))
    await reload

    expect(modal.localWellness.comments).toBe('')
    expect(modal.loading).toBe(false)
  })
})

// Fails on local date arithmetic only when run with a zone that changes clocks
describe(`WellnessModal seven day trend (TZ=${process.env.TZ})`, () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks for seven calendar days across a clock change', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1' })
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ date: new Date('2026-11-03T00:00:00Z'), open: true })

    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
        '/api/wellness/trend?startDate=2026-10-28&endDate=2026-11-03'
      )
    )
  })
})

describe('WellnessModal sleep and readiness', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['a wellness record', { sleepHours: 5.5 }],
    ['a record in seconds', { sleepHours: null, sleepSecs: 19800 }],
    ['a daily metric', { sleepHours: null, hoursSlept: 5.5 }]
  ])('shows and uses the sleep of %s', async (_name, sleep) => {
    const { wrapper } = await openWith({ id: 'wellness-1', ...sleep }, [
      { date: '2026-01-01', hoursSlept: 7 },
      { date: '2026-01-02', hoursSlept: 5.5 }
    ])

    await vi.waitFor(() => expect(wrapper.text()).toContain('wellness_modal_sleep_duration'))
    expect(wrapper.text()).toContain('athlete_profile_short_sleep')
    expect((wrapper.vm as any).getTrainingRecommendation()).toBe('wellness_modal_rec_low')
  })

  it('keeps showing sleep stored in seconds after saving', async () => {
    const { wrapper } = await openWith({ id: 'wellness-1', sleepHours: null, sleepSecs: 19800 })
    const modal = wrapper.vm as any
    modal.localWellness.comments = 'Slept badly'
    await modal.saveWellness()

    expect(modal.wellnessData.sleepHours).toBe(5.5)
  })

  it('reads each day of the trend on its own scale', async () => {
    const { wrapper } = await openWith(
      {
        id: 'wellness-1',
        readiness: 7,
        readinessScale: 'HRV4TRAINING',
        history: [{ source: 'garmin', changes: 'created' }]
      },
      [{ date: '2026-01-01', readiness: 9, readinessOutOf: 10 }]
    )
    await vi.waitFor(() => expect((wrapper.vm as any).readinessTrend).toEqual([90]))
    expect(wrapper.text()).toContain('7/10')
  })

  it('compares readiness on one scale', async () => {
    const { wrapper } = await openWith({ id: 'wellness-1', readiness: 77 }, [
      { date: '2026-01-01', readiness: 7 }
    ])

    await vi.waitFor(() => expect(wrapper.text()).toContain('+10%'))
    expect(wrapper.text()).toContain('77%')
  })
})

describe('WellnessModal editor, trends and advice', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('does not send back a value that another device changed before the last save', async () => {
    const { wrapper, fetchMock } = await openWith({ id: 'wellness-1', mood: 4, soreness: 3 })
    const modal = wrapper.vm as any
    const normal = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation((url: string, options?: any) =>
      options?.method === 'PATCH'
        ? Promise.resolve({
            success: true,
            wellness: { id: 'wellness-1', mood: 4, soreness: 8, ...options.body }
          })
        : normal(url, options)
    )

    modal.localWellness.mood = 6
    await modal.saveWellness()

    expect(modal.localWellness.soreness).toBe(8)
    modal.localWellness.comments = 'Better'
    expect(modal.changedValues).toEqual({ comments: 'Better' })
  })

  it('compares a reading with the days before it only', async () => {
    const day = (date: string, hrv: number) => ({ date: `2026-01-${date}`, hrv })
    const { wrapper } = await openWith({ id: 'day', hrv: 30, restingHr: 50 }, [
      day('01', 60),
      day('02', 30)
    ])
    await vi.waitFor(() => expect(wrapper.text()).toContain('-50%'))
    // Resting HR has no earlier reading, so it has no trend
    expect(wrapper.findAllComponents({ name: 'TrendIndicator' })).toHaveLength(1)
  })

  it('advises rest on a low recovery score despite a good HRV and night', async () => {
    const { wrapper } = await openWith({
      id: 'day',
      recoveryScore: 10,
      hrv: 65,
      sleepHours: 8
    })
    expect(wrapper.text()).toContain('wellness_modal_rec_low')
    expect(wrapper.text()).not.toContain('wellness_modal_rec_good')
  })
})

describe('WellnessModal extras', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each(['/trend', '/definitions'])('keeps the day when %s fails', async (failing) => {
    vi.stubGlobal('$fetch', async (url: string) => {
      if (url.includes(failing)) throw new Error('offline')
      if (url.includes('/trend') || url.includes('/definitions')) return []
      return { id: 'day', mood: 7 }
    })
    const wrapper = await mountSuspended(WellnessModal, {
      props: { open: true, date: new Date('2026-01-02T00:00:00Z') },
      global: {
        stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
      }
    })
    await flushPromises()

    expect((wrapper.vm as any).wellnessData?.id).toBe('day')
    expect((wrapper.vm as any).fetchError).toBeNull()
    expect(wrapper.text()).toContain('wellness_modal_insights')
    wrapper.unmount()
  })
})

describe('WellnessModal sleep trend', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('labels a night without sleep and fits a long one', async () => {
    const at = (day: number, sleepHours: number) => ({
      date: `2026-01-0${day}T00:00:00.000Z`,
      sleepHours
    })
    const { wrapper } = await openWith({ id: 'day' }, [at(1, 0), at(2, 16)])
    await vi.waitFor(() => expect(wrapper.text()).toContain('0.0 h'))

    const heights = wrapper
      .findAll('.hover\\:bg-data-purple')
      .map((bar) => (bar.element as HTMLElement).style.height)
    expect(heights).toEqual(['4px', '100%'])
  })
})
