// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WorkoutsEditModal from '../../../../app/components/workouts/WorkoutsEditModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const workout = {
  id: 'w1',
  title: 'Ride',
  type: 'Ride',
  date: '2026-03-08T08:00:00.000Z',
  durationSec: 3600,
  distanceMeters: 10000,
  tss: 40,
  tags: []
}

async function open(values = {}) {
  const fetchMock = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WorkoutsEditModal, {
    props: { open: true, workout: { ...workout, ...values } },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
    }
  })
  const save = async () => {
    await wrapper.find('form').trigger('submit')
    await flushPromises()
  }
  const sent = () => fetchMock.mock.calls.find((call) => call[1]?.method === 'PATCH')?.[1].body
  return { wrapper, save, sent }
}

const distance = 'input[placeholder="0.00"]'

describe('WorkoutsEditModal', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('discards cancelled entries when it opens again', async () => {
    const { wrapper, save, sent } = await open()

    await wrapper.find(distance).setValue('20')
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await save()

    await vi.waitFor(() => expect(sent()).toBeDefined())
    expect(sent()).toEqual({})
  })

  it('saves a new title of a workout imported with negative values', async () => {
    const odd = { durationSec: -90, distanceMeters: -3, tss: -4, calories: -5 }
    const { wrapper, save, sent } = await open(odd)

    await wrapper.find('input').setValue('Renamed')
    await save()

    await vi.waitFor(() => expect(sent()).toBeDefined())
    expect(sent()).toEqual({ title: 'Renamed' })
  })

  it('saves an emptied distance', async () => {
    const { wrapper, save, sent } = await open()

    await wrapper.find(distance).setValue('')
    await save()

    await vi.waitFor(() => expect(sent()).toBeDefined())
    expect(sent().distanceMeters).toBeNull()
  })

  it('does not send a negative distance', async () => {
    const { wrapper, save, sent } = await open()

    await wrapper.find(distance).setValue('-5')
    await save()

    await vi.waitFor(() => expect(wrapper.text()).toContain('editor_error_number_range'))
    expect(sent()).toBeUndefined()
  })
})

describe('WorkoutsEditModal corrections', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps what was typed when the page reloads the workout', async () => {
    const { wrapper, save, sent } = await open()

    await wrapper.find('input').setValue('Renamed')
    await wrapper.setProps({ workout: { ...workout, aiAnalysisStatus: 'COMPLETED' } })
    await save()

    await vi.waitFor(() => expect(sent()).toBeDefined())
    expect(sent()).toEqual({ title: 'Renamed' })
  })

  it('takes over another workout while it is open', async () => {
    const { wrapper } = await open()

    await wrapper.setProps({ workout: { ...workout, id: 'w2', title: 'Run' } })

    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('Run')
  })

  it('shows recorded zeros and saves an entered one', async () => {
    const { wrapper, save, sent } = await open({ distanceMeters: 0, elevationGain: 0 })
    const state = (wrapper.vm as any).state

    expect(state).toMatchObject({ distanceKm: 0, elevationGain: 0 })
    await wrapper.find(distance).setValue('5')
    await wrapper.find(distance).setValue('0')
    await save()

    await vi.waitFor(() => expect(sent()).toBeDefined())
    expect(sent()).toEqual({})
  })

  it('sends a distance changed to zero as zero', async () => {
    const { wrapper, save, sent } = await open()

    await wrapper.find(distance).setValue('0')
    await save()

    await vi.waitFor(() => expect(sent()).toBeDefined())
    expect(sent()).toEqual({ distanceMeters: 0 })
  })
})
