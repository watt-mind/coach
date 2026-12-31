// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi } from 'vitest'
import Overview from '../../../../app/pages/library/plans/[id]/overview.vue'
const navigate = vi.hoisted(() => vi.fn())
mockNuxtImport('navigateTo', () => navigate)
const state = vi.hoisted(() => ({ plan: {} as any }))
mockNuxtImport('usePageData', () => () => {
  const answer = { data: ref(state.plan), pending: ref(false), error: ref(null) }
  return Object.assign(Promise.resolve(answer), answer) as any
})
mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { id: 'me' } }) }))
vi.mock('@tolgee/vue', async (orig) => ({
  ...(await orig<any>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
it.each([
  ['me', 'PUBLIC', 'FREE', true, false],
  // The own template of a coach who acts as an athlete
  ['coach', 'PRIVATE', 'PRIVATE', true, false],
  ['other', 'TEAM', 'PRIVATE', false, true],
  ['other', 'PUBLIC', 'FREE', false, true],
  ['other', 'PUBLIC', 'RESTRICTED', false, false]
] as const)(
  'shows actions for %s %s %s',
  async (userId, visibility, accessState, own, canImport) => {
    state.plan = {
      id: 'p',
      userId,
      isEditable: own,
      visibility,
      accessState,
      blocks: [],
      name: 'Base'
    }
    const w = await mountSuspended(Overview, {
      shallow: true,
      global: {
        stubs: {
          UDashboardPanel: { template: '<div><slot name="header"/></div>' },
          UDashboardNavbar: { template: '<div><slot name="right"/></div>' },
          UButton: { template: '<button><slot/></button>' }
        }
      }
    })
    expect.soft(w.text().includes('overview_use_plan')).toBe(own)
    expect.soft(w.text().includes('overview_edit_structure')).toBe(own)
    expect(w.text().includes('plans_import_to_library')).toBe(canImport)
    if (canImport) {
      const request = vi.fn().mockResolvedValue({ planId: 'copy' })
      vi.stubGlobal('$fetch', request)
      await (w.vm as any).importPlan()
      expect(request).toHaveBeenCalledWith('/api/library/plans/p/import', {
        method: 'POST',
        body: { folderId: null, creationId: expect.any(String) }
      })
      expect(navigate).toHaveBeenCalledWith('/library/plans/copy/overview')
    }
  }
)
