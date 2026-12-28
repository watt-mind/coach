// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import PlanAIModal from '../../../../../app/components/plans/PlanAIModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ({ value: undefined })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('offers only workouts that are not completed as anchors (CW-1192)', async () => {
  const workout = { date: '2026-03-16T00:00:00Z', type: 'Ride' }
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue([
      { ...workout, id: 'done', title: 'Finished ride', completed: true },
      { ...workout, id: 'open', title: 'Planned ride', completed: false }
    ])
  )
  const wrapper = await mountSuspended(PlanAIModal, {
    props: { modelValue: false, startDate: '2026-03-16', endDate: '2026-03-22' },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })
  await wrapper.setProps({ modelValue: true })
  await flushPromises()

  expect(wrapper.text()).toContain('Planned ride')
  expect(wrapper.text()).not.toContain('Finished ride')
})

const plannedOn = (date: string) => [
  { id: date, title: `Tempo ${date}`, date: `${date}T00:00:00Z`, type: 'Run', completed: false }
]
const mountModal = () =>
  mountSuspended(PlanAIModal, {
    props: { modelValue: true, startDate: '2027-01-04', endDate: '2027-01-10' },
    global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
  })
const generateButton = (wrapper: Awaited<ReturnType<typeof mountModal>>) =>
  wrapper.findAll('button').find((button) => button.text() === 'ai_generate')!

it('shows only the workouts of the week it plans (CW-1521)', async () => {
  const answers: Record<string, (workouts: object[]) => void> = {}
  vi.stubGlobal(
    '$fetch',
    vi.fn(
      (_url: string, { query }: any) => new Promise((done) => (answers[query.startDate] = done))
    )
  )
  const wrapper = await mountModal()
  await wrapper.setProps({ modelValue: false })
  await wrapper.setProps({ modelValue: true, startDate: '2027-01-11', endDate: '2027-01-17' })
  expect(generateButton(wrapper).attributes('disabled')).toBeDefined()

  answers['2027-01-11']!(plannedOn('2027-01-12'))
  await flushPromises()
  answers['2027-01-04']!(plannedOn('2027-01-05'))
  await flushPromises()

  expect(wrapper.text()).toContain('Tempo 2027-01-12')
  expect(wrapper.text()).not.toContain('Tempo 2027-01-05')
  expect(generateButton(wrapper).attributes('disabled')).toBeUndefined()
})

it('plans no week whose workouts could not be loaded (CW-1521)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(plannedOn('2027-01-05'))
  )
  const wrapper = await mountModal()
  await flushPromises()
  expect(wrapper.text()).toContain('ai_workouts_load_failed')
  expect(generateButton(wrapper).attributes('disabled')).toBeDefined()

  await wrapper
    .findAll('button')
    .find((button) => !button.text().startsWith('ai_') && !button.text().startsWith('dashboard_'))!
    .trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Tempo 2027-01-05')
  expect(wrapper.text()).not.toContain('ai_workouts_load_failed')
  expect(generateButton(wrapper).attributes('disabled')).toBeUndefined()
})

it('protects the instructions and chosen sessions while submitting the plan', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(plannedOn('2027-01-05')))
  const wrapper = await mountModal()
  await flushPromises()
  const instructions = wrapper.get('textarea')
  await instructions.setValue('Easy week')
  await wrapper.setProps({ loading: true })
  expect(instructions.element.closest('[inert]')).toBeTruthy()
  await wrapper.setProps({ loading: false })
  expect(instructions.element.closest('[inert]')).toBeNull()
  expect(instructions.element.value).toBe('Easy week')
})
