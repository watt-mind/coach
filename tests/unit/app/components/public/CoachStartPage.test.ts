// @vitest-environment nuxt

import { flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, reactive, ref, shallowRef } from 'vue'
import CoachStartPage from '../../../../../app/components/public/CoachStartPage.vue'
import en from '../../../../../app/i18n/en/public-coach.json'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: keyof typeof en) => en[key]) })
}))

const { toastAdd } = vi.hoisted(() => ({ toastAdd: vi.fn() }))

const startPage = (headline: string) => ({ settings: { headline }, sections: [] })

const route = reactive({
  path: '/coach/someone/start',
  params: { slug: 'someone' },
  query: {} as Record<string, string>
})

mockNuxtImport('useRoute', () => () => route)
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useFetch', () => async () => ({
  data: shallowRef({
    start: { coach: { name: 'Coach' }, startPage: startPage('Public') },
    viewer: { isOwner: true }
  }),
  pending: ref(false),
  refresh: vi.fn()
}))

const Rail = defineComponent({
  name: 'CoachStartPageEditorRail',
  props: { startPage: { type: Object, default: null } },
  template: '<div />'
})

const privateLoads: { resolve: (value: any) => void; reject: (error: any) => void }[] = []

const mountInEditMode = async () => {
  const wrapper = await mountSuspended(CoachStartPage, {
    global: { stubs: { CoachStartPageEditorRail: Rail } }
  })
  return { wrapper, rail: () => wrapper.findComponent(Rail) }
}

describe('CoachStartPage edit mode', () => {
  beforeEach(async () => {
    route.query = { edit: '1' }
    privateLoads.length = 0
    toastAdd.mockClear()
    const fetch = vi.fn(
      () => new Promise((resolve, reject) => privateLoads.push({ resolve, reject }))
    )
    vi.stubGlobal('$fetch', Object.assign(fetch, { raw: vi.fn(async () => ({ _data: {} })) }))
  })

  it('mounts the editor only with the private copy', async () => {
    const { wrapper, rail } = await mountInEditMode()

    expect(rail().exists()).toBe(false)
    expect(wrapper.text()).toContain('Public')

    privateLoads[0]!.resolve({ startPage: startPage('Private') })
    await flushPromises()

    expect(rail().props('startPage')).toEqual(startPage('Private'))
    wrapper.unmount()
  })

  it('keeps the editor closed and reports a failed load', async () => {
    const { wrapper, rail } = await mountInEditMode()

    privateLoads[0]!.reject(new Error('nope'))
    await flushPromises()

    expect(rail().exists()).toBe(false)
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
    wrapper.unmount()
  })

  it('ignores the response of an earlier edit session', async () => {
    const { wrapper, rail } = await mountInEditMode()

    route.query = {}
    await nextTick()
    route.query = { edit: '1' }
    await nextTick()
    privateLoads[0]!.resolve({ startPage: startPage('Stale') })
    await flushPromises()

    expect(rail().exists()).toBe(false)

    privateLoads[1]!.resolve({ startPage: startPage('Private') })
    await flushPromises()

    expect(rail().props('startPage')).toEqual(startPage('Private'))
    wrapper.unmount()
  })
})
