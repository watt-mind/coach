// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { nextTick, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import CatalogPage from '../../../../../app/components/plans/PublicPlansCatalogPage.vue'

vi.mock('@tolgee/vue', async () => {
  const t = (key: string) => key
  return { useTranslate: () => ({ t: Object.assign(t, { value: t }) }) }
})

const address = vi.hoisted(() => ({ query: {} as Record<string, string> }))
const route = reactive({ params: {}, query: address.query, path: '/training-plans' })
mockNuxtImport('useRoute', () => () => route)
mockNuxtImport('useFetch', () => () => ({
  data: ref({ plans: [] }),
  pending: ref(false),
  error: ref(null),
  refresh: vi.fn()
}))

describe('public plan catalog', () => {
  it('follows the address back to the filters searched before', async () => {
    route.query = { q: 'Cycling', sort: 'newest' }
    const vm = (await mountSuspended(CatalogPage, { shallow: true })).vm as any
    expect(vm.filters).toMatchObject({ q: 'Cycling', sort: 'newest' })

    route.query = { q: 'Marathon', daysPerWeek: '4' }
    await nextTick()

    expect(vm.filters).toMatchObject({ q: 'Marathon', daysPerWeek: 4, sort: 'featured' })
  })
})
