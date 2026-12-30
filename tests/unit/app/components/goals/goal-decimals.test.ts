// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import EventGoalWizard from '../../../../../app/components/goals/EventGoalWizard.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${Object.values(params).join(' | ')}` : key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['PERFORMANCE', '5k Pace (min/km)', ['5.25', '4.75']],
  ['CONSISTENCY', 'Hours', ['7.5']]
] as const)('saves fractional values for %s goals', async (type, metric, values) => {
  const save = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', save)
  const wrapper = await mountSuspended(EventGoalWizard, {
    props: { goal: { id: 'goal-1', title: 'Spring', type, metric } },
    global: { stubs: { UInput: true, USelect: true, UTextarea: true, UButton: true } }
  })
  const inputs = wrapper.findAll<HTMLInputElement>('input')
  expect(inputs).toHaveLength(values.length)
  for (const [i, value] of values.entries()) {
    await inputs[i]!.setValue(value)
    await inputs[i]!.trigger('blur')
  }
  await flushPromises()
  await (wrapper.vm as any).saveGoal()
  const patch = save.mock.calls.find(([, options]) => options?.method === 'PATCH')?.[1].body
  expect(patch).toMatchObject(
    type === 'PERFORMANCE' ? { currentValue: 5.25, targetValue: 4.75 } : { targetValue: 7.5 }
  )
})
