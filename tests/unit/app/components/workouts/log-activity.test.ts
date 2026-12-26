// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import LogActivityModal from '../../../../../app/components/workouts/LogActivityModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const sent: any[] = []
vi.stubGlobal('$fetch', async (_url: string, options: any) => {
  sent.push(options.body)
  return { success: true }
})

async function open(date: string) {
  const wrapper = await mountSuspended(LogActivityModal, {
    props: { open: true, date },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
    }
  })
  const type = async (selector: string, value: string) => {
    await wrapper.get(selector).setValue(value)
  }
  return { wrapper, type, submit: () => wrapper.get('form').trigger('submit') }
}

describe('logging an activity by hand', () => {
  beforeEach(() => {
    sent.length = 0
  })

  it('sends the workout for its day', async () => {
    const { wrapper, type, submit } = await open('2026-01-14')
    await type('input[aria-required]', 'Lunch run')
    await type('input[placeholder="60"]', '30.5')
    await submit()
    await submit()
    await flushPromises()

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      title: 'Lunch run',
      durationSec: 1830,
      date: '2026-01-14',
      distanceMeters: null
    })
    expect(wrapper.emitted('created')).toHaveLength(1)
  })

  it.each([
    ['a negative duration', '2026-01-14', '-5'],
    ['a day to come', '2999-01-01', '60']
  ])('refuses %s', async (_name, date, minutes) => {
    const { type, submit } = await open(date)
    await type('input[aria-required]', 'Lunch run')
    await type('input[placeholder="60"]', minutes)
    await submit()
    await flushPromises()

    expect(sent).toHaveLength(0)
  })
})
