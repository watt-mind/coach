// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import AiFeedback from '../../../../app/components/AiFeedback.vue'
import AiFeedbackForm from '../../../../app/components/AiFeedbackForm.vue'

const { add } = vi.hoisted(() => ({ add: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add }))
mockNuxtImport('useAnalytics', () => () => ({ trackAiFeedback: vi.fn() }))
vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: ref((key: string) => key) }) }))

afterEach(() => {
  add.mockClear()
  vi.unstubAllGlobals()
})

it('explains a failed rating and keeps the previous vote', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(new Error('offline')))
  const wrapper = await mountSuspended(AiFeedback, {
    shallow: true,
    props: { llmUsageId: 'rating', initialFeedback: 'THUMBS_DOWN' }
  })
  const vm = wrapper.vm as any
  await vm.submitFeedback('THUMBS_UP')
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'ai_feedback_failed', color: 'error' })
  )
  expect(vm.feedback).toBe('THUMBS_DOWN')
  expect(wrapper.emitted('rated')).toBeUndefined()
})

it('explains a failed comment and lets the athlete retry with the same text', async () => {
  const post = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
  vi.stubGlobal('$fetch', post)
  const wrapper = await mountSuspended(AiFeedbackForm, { shallow: true, props: { roomId: 'one' } })
  const vm = wrapper.vm as any
  vm.feedbackText = 'Missed my rest day'
  await vm.submitTextFeedback()
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'ai_feedback_failed', color: 'error' })
  )
  expect(wrapper.emitted('submit')).toBeUndefined()
  expect(vm.loading).toBe(false)
  await vm.submitTextFeedback()
  expect(wrapper.emitted('submit')).toEqual([['Missed my rest day']])
})
