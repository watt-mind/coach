import { expect, it } from 'vitest'
import { configurePrefetch } from '../../shared/asset-prefetch'

it.each([
  'utils/sentry-replay.ts',
  'components/dashboard/ShareCoachWattsModal.vue',
  'locale-messages/ja.ts'
])('skips deferred prefetch while preserving active preloads for %s', (source) => {
  const chunk = { src: 'app/' + source, preload: true, prefetch: true }
  const byKey = { prefetch: true }
  const other = { src: 'pages/share/index.vue', prefetch: true }
  configurePrefetch({ chunk, [source]: byKey, other })
  expect(chunk).toMatchObject({ prefetch: false, preload: true })
  expect(byKey.prefetch).toBe(false)
  expect(other.prefetch).toBe(true)
})
