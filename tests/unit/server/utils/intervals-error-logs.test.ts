import { afterEach, expect, it, vi } from 'vitest'

import { updateIntervalsActivityDescription } from '../../../../server/utils/intervals'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('keeps the provider response out of the thrown error (CW-1260)', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('the text of the athlete', { status: 422, statusText: 'Unprocessable Entity' })
    )
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})

  await expect(
    updateIntervalsActivityDescription({ accessToken: 't' } as any, 'i1', 'x')
  ).rejects.toThrow(/^Intervals API error: 422 Unprocessable Entity$/)
})
