// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import CoachingPlanSidebar from '../../../../../app/components/coaching/CoachingPlanSidebar.vue'

const { fetchMock, toastAddMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  toastAddMock: vi.fn()
}))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  }
}))

mockNuxtImport('useToast', () => () => ({ add: toastAddMock }))
mockNuxtImport('useServerMessage', () => () => ({ serverError: (e: any) => e?.message || '' }))
mockNuxtImport('useFormat', () => () => ({ formatDuration: (s: number) => `${s}s` }))
mockNuxtImport('useLibrarySource', () => () => ({
  source: ref('athlete'),
  options: ref([]),
  isCoachingMode: ref(false)
}))
mockNuxtImport('useTrainingPlanFolders', () => () => ({
  tree: ref([]),
  counts: ref({}),
  selectedScope: ref('all'),
  selectedFolderLabel: ref('All'),
  expandedSet: ref(new Set()),
  scopedFolderIds: ref(null),
  setSelectedScope: vi.fn(),
  toggleExpanded: vi.fn()
}))
mockNuxtImport('navigateTo', () => vi.fn())

const mountSidebar = () =>
  mountSuspended(CoachingPlanSidebar, {
    props: {
      libraryScope: 'athlete',
      templates: [
        { id: 'plan-1', name: 'Own Plan', _count: { blocks: 1 } },
        { id: 'plan-2', name: 'Team Plan', visibility: 'TEAM', _count: { blocks: 1 } }
      ]
    },
    global: {
      mocks: {
        $t: (input: any) => (typeof input === 'string' ? input : input?.key || '')
      },
      stubs: {
        UInput: { template: '<input />' },
        UButton: {
          emits: ['click'],
          template: '<button @click="$emit(\'click\')"><slot /></button>'
        },
        UIcon: { template: '<span />' },
        UBadge: { template: '<span />' },
        USkeleton: { template: '<div />' },
        UModal: { template: '<div />' },
        UDropdownMenu: { template: '<div><slot /></div>' },
        PlanFolderTree: { template: '<div />' }
      }
    }
  })

describe('CoachingPlanSidebar plan loading and error state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('$fetch', fetchMock)
  })

  it('shows the changed focus, translates keys and keeps free text and the empty fallback', async () => {
    fetchMock.mockResolvedValueOnce({
      blocks: [
        {
          id: 'b1',
          weeks: [
            { id: 'w1', focus: 'Old focus', focusLabel: 'New focus', focusKey: 'TEMPO' },
            { id: 'w2', focusKey: 'RECOVERY' },
            { id: 'w3', focus: 'Hill repeats' },
            { id: 'w4' }
          ]
        }
      ]
    })
    const wrapper = await mountSidebar()
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Own Plan'))!
      .trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('New focus')
    expect(wrapper.text()).not.toContain('Old focus')
    expect(wrapper.text()).toContain('dashboard_focus_option_recovery')
    expect(wrapper.text()).toContain('Hill repeats')
    expect(wrapper.text().match(/sidebar_focus_general/g)).toHaveLength(1)
    wrapper.unmount()
  })

  it('fetches template details from /api/library/plans/:id/architect and does not keep stale plan on error', async () => {
    fetchMock
      .mockResolvedValueOnce({
        id: 'plan-1',
        name: 'Own Plan',
        blocks: [{ id: 'b1', name: 'Base', weeks: [] }]
      })
      .mockRejectedValueOnce(new Error('Plan unavailable'))

    const wrapper = await mountSidebar()
    const planButtons = wrapper.findAll('button').filter((b) => b.text().includes('Plan'))

    await planButtons[0]!.trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/library/plans/plan-1/architect')
    expect(wrapper.text()).toContain('Own Plan')

    // Go back to list and click plan-2 which fails
    const backBtn = wrapper.findAll('button').find((b) => b.text().includes('sidebar_back'))!
    await backBtn.trigger('click')
    await flushPromises()

    const plan2Btn = wrapper.findAll('button').find((b) => b.text().includes('Team Plan'))!
    await plan2Btn.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/library/plans/plan-2/architect')
    expect(toastAddMock).toHaveBeenCalled()
    // Should return to the list instead of rendering stale Own Plan detail
    expect(wrapper.find('h3').exists()).toBe(false)

    wrapper.unmount()
  })
})

it('reports each plan tab to the calendar', async () => {
  const wrapper = await mountSidebar()
  for (const type of ['favorites', 'team', 'public', 'all']) {
    const toggle = wrapper.findAll('button').find((b) => /sidebar_tab_|nav_team/.test(b.text()))!
    await toggle.trigger('click')
    expect(wrapper.emitted('update:tab')?.at(-1)).toEqual([type])
  }
  wrapper.unmount()
})
