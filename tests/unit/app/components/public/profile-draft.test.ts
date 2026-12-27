// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { shallowRef, ref, nextTick } from 'vue'
import { it, expect, vi, afterEach } from 'vitest'
import { buildDefaultCoachPublicProfile } from '#shared/public-presence'
import Page from '~/components/public/PublicProfilePage.vue'

vi.mock('@tolgee/vue', async (orig) => ({
  ...(await orig<any>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
mockNuxtImport('useRoute', () => () => ({
  path: '/coach/pat',
  query: { edit: '1' },
  params: { slug: 'pat' }
}))
const fetchPage = vi.hoisted(() => vi.fn())
mockNuxtImport('useFetch', () => fetchPage)
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

async function openProfile() {
  const profile = buildDefaultCoachPublicProfile()
  const summary = () => ({
    viewer: { isOwner: true },
    profile: buildDefaultCoachPublicProfile(),
    plans: [{ id: 'p1' }]
  })
  const data = shallowRef(summary())
  const refresh = vi.fn(async () => {
    data.value = summary()
    await nextTick()
  })
  fetchPage.mockReturnValue({ data, refresh })
  const patch = Promise.withResolvers<{ profile: typeof profile }>()
  const get = vi.fn(() => ({
    profile,
    availablePlans: [{ id: 'p1', sampleWeeks: [{ id: 'week-2', weekNumber: 2 }] }]
  }))
  const save = vi.fn(() => patch.promise)
  vi.stubGlobal('$fetch', (_: string, options?: { method?: string }) =>
    options?.method === 'PATCH' ? save() : get()
  )
  const wrapper = await mountSuspended(Page, { shallow: true, props: { role: 'coach' } })
  await flushPromises()
  const vm = wrapper.vm as any
  expect(get).toHaveBeenCalledOnce()
  return { vm, profile, patch, get, save, refresh, data }
}

it('keeps private sample weeks when refreshing public plan summaries after saving', async () => {
  const { vm, profile, patch, refresh, data } = await openProfile()
  expect(vm.availablePlans[0].sampleWeeks[0].id).toBe('week-2')
  patch.resolve({ profile })
  await vm.saveProfile()
  expect(refresh).toHaveBeenCalledOnce()
  expect(vm.availablePlans[0].sampleWeeks).toEqual([{ id: 'week-2', weekNumber: 2 }])
  expect(data.value.plans).toEqual([{ id: 'p1' }])
})

it('submits only one patch while the first save is pending', async () => {
  const { vm, profile, patch, save, refresh } = await openProfile()
  const first = vm.saveProfile()
  const second = vm.saveProfile()
  patch.resolve({ profile })
  await Promise.all([first, second])
  expect(save).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledOnce()
})

it('does not reload an older private draft during the public refresh', async () => {
  const { vm, profile, patch, get, refresh } = await openProfile()
  patch.resolve({
    profile: { ...profile, settings: { ...profile.settings, bio: 'Saved biography' } }
  })
  await vm.saveProfile()
  await flushPromises()
  expect(refresh).toHaveBeenCalledOnce()
  expect(get).toHaveBeenCalledOnce()
  expect(vm.editableProfile.settings.bio).toBe('Saved biography')
})
