// @vitest-environment nuxt

import { flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import EmailsOffNotice from '../../../../app/components/dashboard/EmailsOffNotice.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: addToast }))

const saved: any[] = []
let show: boolean
let dailyChosen: boolean
let failing: boolean

async function openNotice() {
  const wrapper = await mountSuspended(EmailsOffNotice)
  await flushPromises()
  const press = async (label: string) => {
    await wrapper
      .findAll('button')
      .find((button) => button.text() === label)!
      .trigger('click')
    await flushPromises()
  }
  return { wrapper, press }
}

describe('EmailsOffNotice', () => {
  beforeEach(() => {
    saved.length = 0
    show = true
    dailyChosen = false
    failing = false
    addToast.mockClear()
    const fetch = vi.fn(async (_url: string, options?: any) => {
      if (options?.method !== 'PUT') return { show, dailyChosen }
      if (failing) throw new Error('offline')
      saved.push(options.body)
      return {}
    })
    vi.stubGlobal('$fetch', Object.assign(fetch, { raw: vi.fn(async () => ({ _data: {} })) }))
  })

  it('stays away from everyone else', async () => {
    show = false
    const { wrapper } = await openNotice()
    expect(wrapper.text()).toBe('')
  })

  it.each([
    ['emails_off_notice_switch_on', false, { globalUnsubscribe: false, dailyCoach: false }, 1],
    ['emails_off_notice_switch_on', true, { globalUnsubscribe: false }, 1],
    ['emails_off_notice_keep_off', false, { globalUnsubscribe: true }, 0]
  ])('saves %s (daily chosen: %s) and goes away', async (label, daily, body, toasts) => {
    dailyChosen = daily
    const { wrapper, press } = await openNotice()
    expect(saved).toEqual([])

    await press(label)

    expect(saved).toEqual([body])
    expect(wrapper.text()).toBe('')
    expect(addToast).toHaveBeenCalledTimes(toasts)
  })

  it('stays when saving fails', async () => {
    failing = true
    const { wrapper, press } = await openNotice()

    await press('emails_off_notice_switch_on')

    expect(wrapper.text()).toContain('emails_off_notice_title')
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'emails_off_notice_failed', color: 'error' })
    )
  })
})
