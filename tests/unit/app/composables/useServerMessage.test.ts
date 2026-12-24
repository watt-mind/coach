// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useServerMessage } from '../../../../app/composables/useServerMessage'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({
    t: ref((key: string, params?: object) => `${key}${params ? JSON.stringify(params) : ''}`)
  })
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

describe('useServerMessage (CW-1176)', () => {
  const { serverError, errorText, serverText } = useServerMessage()

  it('translates by the code of the response', () => {
    const error = { data: { message: 'reworded since', data: { code: 'share_link_expired' } } }

    expect(serverError(error)).toBe('share_link_expired')
  })

  it('reads the body the chat transport puts in the message', () => {
    const error = new Error(
      JSON.stringify({ message: 'This chat is read-only. Please start a new chat.' })
    )

    expect(serverError(error)).toBe('chat_read_only')
  })

  it('shows an unknown message as it came', () => {
    expect(serverError({ data: { message: 'Something new' } })).toBe('Something new')
    expect(serverText('Something new')).toBe('Something new')
  })

  it('keeps the text of an error the app threw, but not the request line of a failed request', () => {
    expect(errorText(new Error('Own text'))).toBe('Own text')
    expect(errorText({ data: { data: { code: 'share_link_expired' } } })).toBe('share_link_expired')
    expect(
      errorText({
        message: '[POST] "/api/workouts/1/analyze": 500 Server Error',
        data: { message: 'Server Error' }
      })
    ).toBeUndefined()
  })

  it('gives nothing when the server gave no reason, so the caller can use its own text', () => {
    expect(serverError({ data: { message: 'Server Error' } })).toBeUndefined()
    expect(serverError(new Error('Failed to fetch'))).toBeUndefined()
  })
})
