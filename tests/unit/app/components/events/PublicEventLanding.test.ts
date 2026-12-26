// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import PublicEventLanding from '../../../../../app/components/events/PublicEventLanding.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  }
}))

mockNuxtImport('useRoute', () => () => ({
  fullPath: '/events/spring-classic?join=1',
  query: { join: '1' }
}))
mockNuxtImport('useAuth', () => () => ({
  data: ref({ user: { id: 'user-1', name: 'Alex' } })
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useServerMessage', () => () => ({ serverError: (e: any) => e?.message || '' }))
mockNuxtImport('useLocalizedDate', () => () => ({
  formatLocalizedDate: () => 'Jun 10, 2026',
  formatLocalizedDateRange: () => 'Jun 10, 2026'
}))
mockNuxtImport('useLocalePath', () => () => (path: string) => path)
mockNuxtImport('useAnalytics', () => () => ({
  trackPartnerEventView: vi.fn(),
  trackPartnerEventJoinStart: vi.fn(),
  trackPartnerEventJoinSuccess: vi.fn(),
  trackOfficialEventRegistrationClick: vi.fn()
}))
mockNuxtImport('useFetch', () => () => ({
  data: ref({
    event: {
      id: 'ev-1',
      slug: 'spring-classic',
      title: 'Spring Classic',
      date: '2026-06-10T00:00:00.000Z',
      type: 'Ride'
    },
    enrollment: { enrolled: false },
    relatedEvents: []
  }),
  pending: ref(false),
  error: ref(null),
  refresh: vi.fn()
}))

const UModalStub = defineComponent({
  name: 'UModal',
  props: { open: { type: Boolean, default: false } },
  emits: ['update:open'],
  template:
    '<div class="confirm-modal" :data-open="String(open)"><slot name="body" /><slot name="footer" /></div>'
})

describe('PublicEventLanding ?join=1 confirmation modal', () => {
  it('opens once for ?join=1 and stays closed after the user cancels', async () => {
    const wrapper = await mountSuspended(PublicEventLanding, {
      props: { slug: 'spring-classic' },
      global: {
        stubs: {
          UModal: UModalStub,
          USkeleton: { template: '<div />' },
          UButton: {
            template: '<button @click="$emit(\'click\')"><slot /></button>'
          },
          UBadge: { template: '<span />' },
          UIcon: { template: '<span />' },
          PublicBreadcrumbs: { template: '<div />' },
          PublicPageSection: { template: '<div><slot /></div>' },
          PublicEventDetail: { template: '<div />' }
        }
      }
    })

    await flushPromises()
    const modal = wrapper.find('.confirm-modal')
    expect(modal.attributes('data-open')).toBe('true')

    // User closes the modal (Esc / X / Cancel)
    wrapper.findComponent(UModalStub).vm.$emit('update:open', false)
    await flushPromises()

    expect(modal.attributes('data-open')).toBe('false')
    wrapper.unmount()
  })
})
