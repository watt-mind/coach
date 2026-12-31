// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BasicSettings from '../../../../app/components/profile/BasicSettings.vue'
import FoodAiModal from '../../../../app/components/nutrition/FoodAiModal.vue'
import WeekTargetsModal from '../../../../app/components/plans/dashboard/PlanWeekTargetsModal.vue'
import RefineModal from '../../../../app/components/dashboard/DashboardRefineRecommendationModal.vue'
import Slideover from '../../../../app/components/recovery/RecoveryContextSlideover.vue'
import WellnessModal from '../../../../app/components/WellnessModal.vue'
import AiSettingsPage from '../../../../app/pages/settings/ai.vue'
import ProfileSettingsPage from '../../../../app/pages/profile/settings.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = Object.assign((key: string) => key, { value: (key: string) => key })
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useAuth', () => () => ({
  getSession: vi.fn(async () => null),
  refresh: vi.fn(async () => null),
  signIn: vi.fn(),
  status: ref('authenticated'),
  data: ref({ user: { timezone: 'UTC' } })
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useFetch', () => async (url: string) => ({
  data: ref(
    url === '/api/profile'
      ? { profile: { name: 'Sam', city: 'Berlin', accounts: [], integrations: [] } }
      : url === '/api/availability'
        ? []
        : url === '/api/settings/ai'
          ? { nickname: 'Sam', nutritionTrackingEnabled: false }
          : {}
  ),
  refresh: vi.fn()
}))

const UModal = { template: '<div><slot name="body" /><slot name="footer" /></div>' }
const pending = () => new Promise(() => {})

afterEach(() => vi.unstubAllGlobals())

describe('profile settings', () => {
  it('keeps typed text through a refresh, and takes the saved profile after its own save', async () => {
    const base = { name: 'Sam', city: 'Berlin', weight: 70, weightUnits: 'Kilograms' }
    const form = await mountSuspended(BasicSettings, {
      shallow: true,
      props: { modelValue: base, email: 'a@example.com' }
    })
    const vm = form.vm as any
    vm.localProfile.city = 'Potsdam'

    await form.setProps({ modelValue: { ...base, weight: 71 } })
    expect([vm.localProfile.city, vm.localProfile.weight]).toEqual(['Potsdam', 71])

    await form.setProps({ loading: true })
    await form.setProps({ modelValue: { ...base, city: 'Potsdam-Mitte' } })
    expect(vm.localProfile.city).toBe('Potsdam-Mitte')
  })

  it('keeps the draft when the save fails', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (_url: string, options: any = {}) => {
        if (options.method === 'PATCH') throw new Error('offline')
        return {}
      })
    )
    const page = await mountSuspended(ProfileSettingsPage, {
      global: {
        stubs: {
          UDashboardPanel: { template: '<div><slot name="body" /></div>' },
          ProfileMissingProfileFieldsGuide: true,
          SettingsAvailabilitySettings: true,
          UModal: true
        }
      }
    })
    await flushPromises()
    const form = page.findComponent(BasicSettings).vm as any
    form.localProfile.city = 'Potsdam'
    form.saveProfile()
    await flushPromises()

    expect(form.localProfile.city).toBe('Potsdam')
  })
})

it('locks the food text and meal while the entry is logged', async () => {
  vi.stubGlobal('$fetch', vi.fn(pending))
  const wrapper = await mountSuspended(FoodAiModal, {
    props: { open: true, date: '2026-07-21' },
    global: { stubs: { UModal } }
  })
  const vm = wrapper.vm as any
  vm.query = 'a banana'
  void vm.onLog()
  await flushPromises()

  expect(wrapper.find('textarea').attributes('disabled')).toBeDefined()
  expect(wrapper.find('[role="combobox"]').attributes('disabled')).toBeDefined()
})

it('keeps instructions that did not reach the server when the dialog is opened again', async () => {
  const wrapper = await mountSuspended(RefineModal, {
    props: { open: true },
    global: { stubs: { UModal, QuotaMeter: true } }
  })
  await wrapper.find('textarea').setValue('Sore left calf')
  await wrapper.setProps({ keepDraft: true, open: false })
  await wrapper.setProps({ open: true })
  expect(wrapper.find('textarea').element.value).toBe('Sore left calf')
})

it('keeps a TSS being typed while the plan reloads after the hours were saved', async () => {
  const week = { focusKey: 'BASE', volumeTargetMinutes: 300, tssTarget: 250, isRecovery: false }
  const wrapper = await mountSuspended(WeekTargetsModal, {
    props: { open: true, week, focusOptions: [] },
    global: { stubs: { UModal } }
  })
  const [hours, tss] = wrapper.findAll('input[type="number"]') as any[]
  await tss.trigger('focus')
  tss.element.value = '40'
  await wrapper.setProps({ week: { ...week, volumeTargetMinutes: 360, tssTarget: 300 } })
  expect([hours.element.value, tss.element.value]).toEqual(['6', '40'])

  tss.element.value = '400'
  await tss.trigger('change')
  expect(wrapper.emitted('tss')).toEqual([[400]])
  await tss.trigger('blur')
  await wrapper.setProps({ week: { ...week, volumeTargetMinutes: 360, tssTarget: 400 } })
  expect(tss.element.value).toBe('400')
})

it('takes no wellness entries while the logs are saved', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn((url: string, options?: { method?: string }) => {
      if (options?.method === 'PATCH') return pending()
      if (url.includes('/trend') || url.includes('/definitions')) return Promise.resolve([])
      return Promise.resolve(url.startsWith('/api/wellness/') ? { id: 'w1' } : {})
    })
  )
  const wrapper = await mountSuspended(WellnessModal, {
    props: { open: false, date: new Date('2026-01-02T00:00:00Z') },
    global: { stubs: { UModal } }
  })
  await wrapper.setProps({ open: true })
  await vi.waitFor(() => expect(wrapper.find('textarea').exists()).toBe(true))
  await wrapper.find('textarea').setValue('Sore legs')
  void (wrapper.vm as any).saveWellness()
  await flushPromises()

  expect(wrapper.find('textarea').element.closest('fieldset')?.disabled).toBe(true)
  for (const slider of wrapper.findAll('[role="slider"]')) {
    expect(slider.attributes('data-disabled')).toBeDefined()
  }
})

describe('AI settings', () => {
  it('saves once at a time and tells the app that nutrition is on', async () => {
    let finish!: (value: unknown) => void
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      .mockResolvedValue({})
    vi.stubGlobal('$fetch', async () => ({}))
    const userStore = useUserStore()
    userStore.user = { nutritionTrackingEnabled: false } as any
    const page = await mountSuspended(AiSettingsPage, {
      shallow: true,
      global: { stubs: { UCard: true, ClientOnly: true } }
    })
    const vm = page.vm as any
    vi.stubGlobal('$fetch', fetchMock)
    const first = vm.saveAiSettings({ nutritionTrackingEnabled: true })
    await vm.saveAiSettings({ nickname: 'Sam' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(page.find('fieldset').attributes('disabled')).toBeDefined()

    finish({})
    await first
    expect(userStore.user?.nutritionTrackingEnabled).toBe(true)
    expect(page.find('fieldset').attributes('disabled')).toBeUndefined()
  })
})

describe('recovery slideover', () => {
  const item = {
    kind: 'daily_checkin',
    sourceRecordId: 'c1',
    editable: true,
    rawAnswerSummary: [
      { id: 'q1', text: 'Rested?', answer: 'YES' },
      { id: 'q2', text: 'Sore?', answer: null }
    ],
    userNotes: null,
    startAt: '2026-05-10T00:00:00Z'
  }
  const open = async (fetchMock: any) => {
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = await mountSuspended(Slideover, {
      shallow: true,
      props: { open: true, item } as any
    })
    return wrapper.vm as any
  }

  it('sends only what was changed in a check-in', async () => {
    const fetchMock = vi.fn().mockResolvedValue({})
    const vm = await open(fetchMock)
    vm.checkinForm.userNotes = 'Feeling better'
    await vm.handleSave()

    expect(fetchMock).toHaveBeenCalledWith('/api/checkin/answer', {
      method: 'POST',
      timeout: 60_000,
      body: {
        checkinId: 'c1',
        answers: {},
        questionTexts: { q1: 'Rested?', q2: 'Sore?' },
        userNotes: 'Feeling better'
      }
    })
  })

  it('shows changed questions without losing what was entered', async () => {
    const stored = [
      { id: 'q1', text: 'Rested?', answer: 'NO' },
      { id: 'q3', text: 'Hungry?', answer: null }
    ]
    const vm = await open(
      vi.fn().mockRejectedValue({ statusCode: 409, data: { data: { questions: stored } } })
    )
    vm.checkinForm.userNotes = 'Feeling better'
    await vm.handleSave()

    expect(vm.checkinForm.userNotes).toBe('Feeling better')
    expect(vm.checkinForm.questions.map((q: any) => [q.id, q.answer])).toEqual([
      ['q1', 'NO'],
      ['q3', undefined]
    ])
  })

  it('cannot be left for another entry while it saves', async () => {
    const vm = await open(vi.fn(pending))
    void vm.handleSave()
    await flushPromises()
    expect(vm.busy).toBe(true)
  })
})
