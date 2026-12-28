// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlanPublicationSettings from '../../../../../app/components/plans/PlanPublicationSettings.vue'
import PlanShareModal from '../../../../../app/components/plans/library/PlanShareModal.vue'

const { fetchMock } = vi.hoisted(() => ({
  fetchMock: vi.fn()
}))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  }
}))

vi.stubGlobal('$fetch', fetchMock)
vi.stubGlobal('useServerMessage', () => ({ serverError: (e: any) => e?.message || '' }))
vi.stubGlobal('useToast', () => ({ add: vi.fn() }))

describe('PlanShareModal team mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/coaching/teams') {
        return [
          {
            id: 'membership-1',
            role: 'OWNER',
            status: 'ACTIVE',
            team: {
              id: 'team-42',
              name: 'Summit Cycling'
            }
          }
        ]
      }
      return { success: true }
    })
  })

  it('excludes Private from the public access choices without changing legacy access', () => {
    const plan = { visibility: 'PUBLIC', accessState: 'PRIVATE' }
    const wrapper = mount(PlanPublicationSettings, {
      props: { plan, weekOptions: [] },
      shallow: true
    })
    const options = (wrapper.vm as any).accessStateOptions
    expect(
      options.filter((option: any) => !option.disabled).map((option: any) => option.value)
    ).toEqual(['RESTRICTED', 'FREE'])
    // Still listed, so that the field shows its label
    expect(options[0]).toMatchObject({ value: 'PRIVATE', disabled: true })
    expect(plan.accessState).toBe('PRIVATE')
  })
  it('offers team names in the architect and stores their IDs', async () => {
    const plan = { visibility: 'TEAM', teamId: null }
    const wrapper = mount(PlanPublicationSettings, {
      props: { plan, weekOptions: [] },
      shallow: true,
      global: { stubs: { UFormField: { template: '<div><slot/></div>' } } }
    })
    await flushPromises()
    const select = wrapper
      .findAllComponents({ name: 'USelectMenu' })
      .find((s: any) => s.props('items')?.[0]?.label === 'Summit Cycling')
    expect(select).toBeDefined()
    select!.vm.$emit('update:modelValue', 'team-42')
    expect(plan.teamId).toBe('team-42')
  })
  it.each(['FREE', 'RESTRICTED'])('saves %s public access explicitly', async (accessState) => {
    const wrapper = mount(PlanShareModal, {
      props: { open: false, plan: { id: 'plan', visibility: 'PUBLIC', accessState } },
      shallow: true
    })
    await wrapper.setProps({ open: true })
    await (wrapper.vm as any).save()
    expect(fetchMock).toHaveBeenCalledWith('/api/library/plans/plan/publication', {
      method: 'PATCH',
      body: { visibility: 'PUBLIC', accessState, teamId: null }
    })
  })
  it('maps TeamMember responses to team.id and team.name and saves with team.id', async () => {
    const wrapper = mount(PlanShareModal, {
      props: {
        open: false,
        plan: { id: 'plan-1', visibility: 'TEAM', teamId: null }
      },
      global: {
        stubs: {
          UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
          UFormField: { template: '<div><slot /></div>' },
          USelectMenu: {
            name: 'USelectMenu',
            props: ['items', 'modelValue'],
            emits: ['update:modelValue'],
            template: '<div class="select-stub" :data-items="JSON.stringify(items)" />'
          },
          UAlert: { template: '<div />' },
          UButton: {
            props: ['disabled'],
            template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
          }
        }
      }
    })

    await wrapper.setProps({ open: true })
    await flushPromises()

    const selects = wrapper.findAllComponents({ name: 'USelectMenu' })
    const teamSelect = selects[1]!
    const parsedItems = JSON.parse(teamSelect.attributes('data-items') || '[]')

    expect(parsedItems).toEqual([{ id: 'team-42', label: 'Summit Cycling' }])

    teamSelect.vm.$emit('update:modelValue', 'team-42')
    await flushPromises()

    const saveBtn = wrapper.findAll('button')[1]!
    await saveBtn.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/library/plans/plan-1/publication', {
      method: 'PATCH',
      body: { visibility: 'TEAM', accessState: 'PRIVATE', teamId: 'team-42' }
    })

    wrapper.unmount()
  })
})
