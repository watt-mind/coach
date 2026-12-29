// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useResourceShare } from '../../../../app/composables/useResourceShare'

const { toastAdd } = vi.hoisted(() => ({ toastAdd: vi.fn() }))

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslate: () => ({ t: { value: (key: string) => key } })
}))
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useServerMessage', () => () => ({ serverError: () => undefined }))

function deferred() {
  let resolve!: (value: { url: string }) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<{ url: string }>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function setup() {
  const requests = { a: deferred(), b: deferred() }
  const fetchMock = vi.fn(
    (_url: string, options: { body: { resourceId: 'a' | 'b' } }) =>
      requests[options.body.resourceId].promise
  )
  vi.stubGlobal('$fetch', fetchMock)
  const id = ref('a')
  return { id, requests, fetchMock, share: useResourceShare('CHAT_ROOM', id) }
}

describe('useResourceShare (CW-813)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('clears the link when the resource changes', async () => {
    const { id, requests, share } = setup()
    const first = share.generateShareLink()
    requests.a.resolve({ url: 'link-a' })
    await first
    expect(share.shareLink.value).toBe('link-a')

    id.value = 'b'
    expect(share.shareLink.value).toBe('')
  })

  it('ignores a response that arrives after switching resource', async () => {
    const { id, requests, share } = setup()
    const first = share.generateShareLink()
    id.value = 'b'
    requests.a.resolve({ url: 'link-a' })

    await expect(first).resolves.toBeUndefined()
    expect(share.shareLink.value).toBe('')
  })

  it('generates for B while A is pending and tracks B only', async () => {
    const { id, requests, share, fetchMock } = setup()
    const first = share.generateShareLink()
    expect(share.generatingShareLink.value).toBe(true)

    id.value = 'b'
    expect(share.generatingShareLink.value).toBe(false)
    const second = share.generateShareLink()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(share.generatingShareLink.value).toBe(true)

    requests.a.resolve({ url: 'link-a' })
    await first
    expect(share.generatingShareLink.value).toBe(true)

    requests.b.resolve({ url: 'link-b' })
    await second
    expect(share.generatingShareLink.value).toBe(false)
    expect(share.shareLink.value).toBe('link-b')
  })

  it('does not report a failure for a resource that is no longer shown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { id, requests, share } = setup()
    const first = share.generateShareLink()
    id.value = 'b'
    requests.a.reject(new Error('boom'))

    await expect(first).resolves.toBeUndefined()
    expect(toastAdd).not.toHaveBeenCalled()
  })

  it('stops sharing the resource and forgets its link', async () => {
    const { requests, share, fetchMock } = setup()
    const first = share.generateShareLink()
    requests.a.resolve({ url: 'link-a' })
    await first

    await share.stopSharing()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/share/stop', {
      method: 'POST',
      body: { resourceType: 'CHAT_ROOM', resourceId: 'a' }
    })
    expect(share.shareLink.value).toBe('')
  })

  it('keeps showing the link when stopping fails', async () => {
    const { requests, share, fetchMock } = setup()
    const first = share.generateShareLink()
    requests.a.resolve({ url: 'link-a' })
    await first

    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await share.stopSharing()
    expect(share.shareLink.value).toBe('link-a')
    expect(share.generatingShareLink.value).toBe(false)
  })
})
