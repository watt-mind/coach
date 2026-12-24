// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'

const { gtag } = vi.hoisted(() => ({ gtag: vi.fn() }))
mockNuxtImport('useGtag', () => () => ({ gtag }))

it('drops events until the visitor has accepted', () => {
  const { trackEvent } = useAnalytics()
  for (const answer of [null, 'essential']) {
    useState('cookie-consent').value = answer
    trackEvent('test')
  }
  expect(gtag).not.toHaveBeenCalled()

  useState('cookie-consent').value = 'all'
  trackEvent('test')
  expect(gtag).toHaveBeenCalledWith('event', 'test', {})
})
