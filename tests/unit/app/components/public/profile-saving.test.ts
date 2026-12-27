// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import { buildDefaultCoachPublicProfile } from '#shared/public-presence'
import Editor from '~/components/public/PublicProfileEditorRail.vue'
it('makes the editor inert only while saving', async () => {
  const wrapper = await mountSuspended(Editor, {
    shallow: true,
    props: { profile: buildDefaultCoachPublicProfile(), open: true, role: 'coach', saving: true },
    global: { stubs: { USlideover: { template: '<div><slot name="content"/></div>' } } }
  })
  expect(wrapper.find('[inert]').exists()).toBe(true)
  await wrapper.setProps({ saving: false })
  expect(wrapper.find('[inert]').exists()).toBe(false)
})

vi.mock('@tolgee/vue', async (orig) => ({
  ...(await orig<any>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
