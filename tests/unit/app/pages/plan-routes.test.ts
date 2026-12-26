// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { reactive, ref, toValue } from 'vue'
import { it, expect, vi } from 'vitest'
import Single from '../../../../app/pages/training-plans/[slug].vue'
import Nested from '../../../../app/pages/training-plans/[sport]/[slug].vue'
import Detail from '../../../../app/components/plans/PublicPlanDetailPage.vue'

import { buildPublicPlanPath, buildTrainingPlansBrowsePath } from '../../../../shared/public-plans'

import Catalog from '~/components/plans/PublicPlansCatalogPage.vue'
const state = vi.hoisted(() => ({ route: null as any, url: null as any }))
mockNuxtImport('useRoute', () => () => state.route)
mockNuxtImport('useFetch', () => (url: any) => {
  state.url = url
  return { data: ref(null), pending: ref(true) }
})
vi.mock('@tolgee/vue', async (orig) => ({
  ...(await orig<any>()),
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ref({ getLanguage: () => 'en' })
}))
it.each([Single, Nested])('follows changes to a plan slug', async (page) => {
  state.route = reactive({ params: { slug: 'first', sport: 'running' } })
  const w = await mountSuspended(page, { shallow: true })
  state.route.params.slug = 'second'
  await w.vm.$nextTick()
  expect(w.html()).toContain('second')
})
it('refetches the new detail URL', async () => {
  state.route = reactive({ params: { slug: 'first' } })
  const w = await mountSuspended(Detail, { shallow: true })
  state.route.params.slug = 'second'
  await w.vm.$nextTick()
  expect(toValue(state.url)).toBe('/api/public/plans/second')
})
it('routes a legacy plan away from the subtype catalog', () => {
  expect(buildPublicPlanPath({ primarySport: 'RUNNING', slug: 'marathon' })).toBe(
    '/training-plans/marathon'
  )
})

it('discards a running subtype when switching to cycling', () => {
  expect(buildTrainingPlansBrowsePath({ sport: 'CYCLING', subtype: 'Marathon' })).toBe(
    '/training-plans/cycling'
  )
  expect(buildTrainingPlansBrowsePath({ sport: 'CYCLING', subtype: 'Gravel' })).toBe(
    '/training-plans/cycling/gravel'
  )
})
it('keeps invalid durations out of public requests', async () => {
  state.route = reactive({ params: {}, query: { lengthWeeks: '60', daysPerWeek: '2.5' } })
  const wrapper = await mountSuspended(Catalog, { shallow: true })
  const vm = wrapper.vm as any
  expect(vm.apiQuery.lengthWeeks).toBeUndefined()
  expect(vm.apiQuery.daysPerWeek).toBeUndefined()
  vm.filters.lengthWeeks = 52
  expect(vm.apiQuery.lengthWeeks).toBe(52)
  vm.filters.lengthWeeks = 60
  expect(vm.apiQuery.lengthWeeks).toBeUndefined()
})
