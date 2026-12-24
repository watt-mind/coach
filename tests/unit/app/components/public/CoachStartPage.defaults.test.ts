// @vitest-environment nuxt

import { flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import CoachStartPage from '../../../../../app/components/public/CoachStartPage.vue'
import { buildDefaultCoachPublicProfile } from '../../../../../shared/public-presence'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({
    t: ref((key: string, params?: { label?: string }) =>
      params?.label ? `[${key}] ${params.label}` : `[${key}]`
    )
  })
}))

const { toastAdd, startPage } = vi.hoisted(() => ({
  toastAdd: vi.fn(),
  startPage: { value: null as any }
}))

mockNuxtImport('useRoute', () => () => ({
  path: '/coach/someone/start',
  params: { slug: 'someone' },
  query: {}
}))
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useAuth', () => () => ({ data: ref({ user: {} }) }))
mockNuxtImport('useFetch', () => async () => ({
  data: shallowRef({
    start: { coach: { name: 'Coach' }, startPage: startPage.value },
    viewer: {}
  }),
  pending: ref(false),
  refresh: vi.fn()
}))

describe('CoachStartPage default texts (CW-1170)', () => {
  it('shows untouched defaults translated and the coach own texts as written', async () => {
    const page = buildDefaultCoachPublicProfile().startPage
    page.steps[1]!.title = 'Bring your race calendar'
    startPage.value = page
    const wrapper = await mountSuspended(CoachStartPage)
    const text = wrapper.text()

    expect(text).toContain('[default_coach_start_step_request_title]')
    expect(text).toContain('Bring your race calendar')
    expect(text).toContain('[default_coach_start_form_title]')
    expect(text).toContain('[default_coach_start_goal_label]')
    expect(text).not.toContain('What are you training for right now?')
  })

  it('names the shown label in errors and submits the stored one', async () => {
    const page = buildDefaultCoachPublicProfile().startPage
    startPage.value = page
    const fetch = vi.fn(async () => ({}))
    vi.stubGlobal('$fetch', Object.assign(fetch, { raw: vi.fn(async () => ({ _data: {} })) }))
    const wrapper = await mountSuspended(CoachStartPage)
    const send = wrapper
      .find('#coach-start-form')
      .findAll('button')
      .find((b) => b.text() === '[submit_request]')!

    await send.trigger('click')
    expect(toastAdd).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description: '[field_required] [default_coach_start_goal_label]'
      })
    )

    await wrapper.find('textarea').setValue('A marathon')
    const selects = wrapper.findAllComponents({ name: 'USelect' })
    expect(selects[0]!.props('items')).toContainEqual({
      label: '[default_coach_start_experience_beginner_label]',
      value: 'beginner'
    })
    selects[0]!.vm.$emit('update:modelValue', 'beginner')
    selects[1]!.vm.$emit('update:modelValue', 'yes')
    await flushPromises()
    await send.trigger('click')
    await flushPromises()

    expect(fetch).toHaveBeenCalledWith(
      '/api/public/coaches/someone/start/request',
      expect.objectContaining({
        body: {
          answers: page.form.fields.map((field) => expect.objectContaining({ label: field.label }))
        }
      })
    )
  })
})
