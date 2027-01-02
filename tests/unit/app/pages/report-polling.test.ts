// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Report from '../../../../app/pages/report/[id].vue'

const { state, request } = vi.hoisted(() => ({ state: {} as any, request: vi.fn() }))

mockNuxtImport('useReportI18n', () => () => ({ tr: (key: string) => key }))
mockNuxtImport('useFormat', () => () => ({ formatDate: () => '' }))
mockNuxtImport('usePageFetch', () => () => request)
mockNuxtImport('usePageData', () => async () => ({ data: state.report, pending: ref(false) }))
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

it('waits for visibility and the previous report request before polling again', async () => {
  state.report = ref({ id: 'r1', type: 'CUSTOM', status: 'PROCESSING' })
  const pending = Promise.withResolvers<any>()
  request.mockReset().mockReturnValue(pending.promise)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  const wrapper = await mountSuspended(Report, { shallow: true })
  try {
    await vi.advanceTimersByTimeAsync(60_000)
    expect.soft(request).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(request).toHaveBeenCalledTimes(1)
    pending.resolve({ ...state.report.value, status: 'COMPLETED' })
    await vi.advanceTimersByTimeAsync(6000)
    expect(state.report.value.status).toBe('COMPLETED')
    expect(request).toHaveBeenCalledTimes(1)
  } finally {
    wrapper.unmount()
    hidden.mockRestore()
  }
})

it('times out a stalled request and resumes polling until the report finishes', async () => {
  state.report = ref({ id: 'r1', type: 'CUSTOM', status: 'PROCESSING' })
  request
    .mockReset()
    .mockImplementationOnce(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          if (options?.timeout) {
            const timer = setInterval(() => {
              clearInterval(timer)
              reject(new Error('timeout'))
            }, options.timeout)
          }
        })
    )
    .mockResolvedValue({ ...state.report.value, status: 'COMPLETED' })
  const wrapper = await mountSuspended(Report, { shallow: true })
  try {
    await vi.advanceTimersByTimeAsync(17_999)
    expect(request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4000)
    expect(request).toHaveBeenCalledTimes(2)
    expect(state.report.value.status).toBe('COMPLETED')
    expect(request.mock.calls[0]![1]).toMatchObject({ timeout: 15_000, retry: 0 })
  } finally {
    wrapper.unmount()
  }
})

it('refreshes immediately on return, replaces an imminent tick and removes the listener', async () => {
  state.report = ref({ id: 'r1', type: 'CUSTOM', status: 'PROCESSING' })
  request.mockReset().mockResolvedValue(state.report.value)
  using hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  using add = vi.spyOn(document, 'addEventListener')
  using remove = vi.spyOn(document, 'removeEventListener')
  const wrapper = await mountSuspended(Report, { shallow: true })
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(5999)
  expect(request).not.toHaveBeenCalled()
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(0)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(2999)
  expect(request).toHaveBeenCalledTimes(2)
  wrapper.unmount()
  const handler = add.mock.calls.find(([name]) => name === 'visibilitychange')?.[1]
  expect(handler).toBeDefined()
  expect(remove).toHaveBeenCalledWith('visibilitychange', handler)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(3000)
  expect(request).toHaveBeenCalledTimes(2)
})
