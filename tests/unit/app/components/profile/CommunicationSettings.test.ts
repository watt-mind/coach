// @vitest-environment nuxt

import { flushPromises } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent } from 'vue'
import CommunicationSettings from '../../../../../app/components/profile/CommunicationSettings.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const Form = defineComponent({
  name: 'UForm',
  props: { state: { type: Object, required: true } },
  emits: ['submit'],
  template: '<form><slot /></form>'
})

const saved: any[] = []
let stored: Record<string, any>

async function openSettings() {
  const wrapper = await mountSuspended(CommunicationSettings, {
    global: { stubs: { UForm: Form } }
  })
  await flushPromises()
  const form = wrapper.findComponent(Form)
  const save = async (changes: Record<string, any>) => {
    Object.assign(form.props('state'), changes)
    form.vm.$emit('submit', { data: { ...form.props('state') } })
    await flushPromises()
    return JSON.parse(JSON.stringify(saved.at(-1)))
  }
  return { wrapper, save }
}

describe('CommunicationSettings global unsubscribe', () => {
  beforeEach(() => {
    saved.length = 0
    stored = { globalUnsubscribe: false }
    const fetch = vi.fn(async (_url: string, options?: any) => {
      if (options?.method === 'PUT') saved.push(options.body)
      return stored
    })
    vi.stubGlobal('$fetch', Object.assign(fetch, { raw: vi.fn(async () => ({ _data: {} })) }))
  })

  it('leaves the setting out when another preference is saved', async () => {
    const { wrapper, save } = await openSettings()
    const body = await save({ marketing: true })
    expect(body).toMatchObject({ marketing: true })
    expect(body).not.toHaveProperty('globalUnsubscribe')
    wrapper.unmount()
  })

  it('sends only the preferences that were changed', async () => {
    const { wrapper, save } = await openSettings()
    expect(await save({ thresholdUpdates: false })).toEqual({ thresholdUpdates: false })
    expect(await save({ dailyCoachDays: ['MONDAY'] })).toEqual({ dailyCoachDays: ['MONDAY'] })
    wrapper.unmount()
  })

  it('sends each deliberate change', async () => {
    stored = { globalUnsubscribe: true }
    const { wrapper, save } = await openSettings()
    expect(await save({ globalUnsubscribe: false })).toMatchObject({ globalUnsubscribe: false })
    expect(await save({ marketing: true })).not.toHaveProperty('globalUnsubscribe')
    expect(await save({ globalUnsubscribe: true })).toMatchObject({ globalUnsubscribe: true })
    wrapper.unmount()
  })
})
