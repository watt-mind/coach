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

async function open() {
  const fetchMock = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(WorkoutsEditModal, {
    props: { open: true, workout },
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
    expect(sent()).toMatchObject({ distanceMeters: 10000 })
  })

  it('does not send a negative distance', async () => {
    const { wrapper, save, sent } = await open()

    await wrapper.find(distance).setValue('-5')
    await save()

    await vi.waitFor(() => expect(wrapper.text()).toContain('editor_error_negative'))
    expect(sent()).toBeUndefined()
  })
})
