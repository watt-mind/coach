// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Report from '../../../../app/pages/report/[id].vue'

const { state, request } = vi.hoisted(() => ({ state: {} as any, request: vi.fn() }))

mockNuxtImport('useReportI18n', () => () => ({ tr: (key: string) => key }))
mockNuxtImport('useFormat', () => () => ({ formatDate: () => '' }))
mockNuxtImport('useRequestFetch', () => () => request)
mockNuxtImport('useAsyncData', () => () => ({ data: state.report, pending: ref(false) }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }))
afterEach(() => vi.useRealTimers())

it.each(['QUEUED', 'PENDING', 'PROCESSING'])(
  'follows a report that is %s until it is done, also over a lost request (CW-1428)',
  async (status) => {
    state.report = ref({ id: 'r1', type: 'CUSTOM', status })
    request
      .mockReset()
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValue({ id: 'r1', type: 'CUSTOM', status: 'COMPLETED' })
    const wrapper = await mountSuspended(Report, { shallow: true })

    await vi.advanceTimersByTimeAsync(3000)
    expect(state.report.value.status).toBe(status)
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.report.value.status).toBe('COMPLETED')
    await vi.advanceTimersByTimeAsync(9000)
    expect(request).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  }
)
