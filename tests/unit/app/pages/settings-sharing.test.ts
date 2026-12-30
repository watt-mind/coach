// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SharingPage from '../../../../app/pages/settings/sharing.vue'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))

const { store } = vi.hoisted(() => ({ store: { isCoachingMode: false } }))
mockNuxtImport('useCoachingStore', () => () => store)

const shared = {
  resourceType: 'WORKOUT',
  resourceId: 'w1',
  title: 'Hill repeats',
  date: '2026-11-30',
  url: 'https://coachwatts.com/share/workouts/t1',
  expiresAt: null
}
const fetchMock = vi.fn()

const mountPage = async () => {
  const wrapper = await mountSuspended(SharingPage)
  await flushPromises()
  return wrapper
}
const press = async (wrapper: any, text: string) => {
  await wrapper
    .findAll('button')
    .find((button: any) => button.text() === text)!
    .trigger('click')
  await flushPromises()
}

describe('shared links in the settings (CW-1578)', () => {
  beforeEach(() => {
    store.isCoachingMode = false
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/share/links' ? [shared] : { ended: 1 }
    )
    vi.stubGlobal('$fetch', fetchMock)
  })

  it('stops sharing only after a second press, and takes the row away', async () => {
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Hill repeats')
    expect(wrapper.find('a').attributes('href')).toBe(shared.url)

    await press(wrapper, 'Stop sharing')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await press(wrapper, 'Stop sharing')

    expect(fetchMock).toHaveBeenLastCalledWith('/api/share/stop', {
      method: 'POST',
      body: { resourceType: 'WORKOUT', resourceId: 'w1' }
    })
    expect(wrapper.text()).not.toContain('Hill repeats')
  })

  it('keeps the row when stopping fails', async () => {
    const wrapper = await mountPage()
    fetchMock.mockRejectedValue(new Error('offline'))
    await press(wrapper, 'Stop sharing')
    await press(wrapper, 'Stop sharing')
    expect(wrapper.text()).toContain('Hill repeats')
  })

  it('says so when loading failed, instead of showing an empty list', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const wrapper = await mountPage()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('asks for nothing in coaching mode', async () => {
    store.isCoachingMode = true
    await mountPage()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
