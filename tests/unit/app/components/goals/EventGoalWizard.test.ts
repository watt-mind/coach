// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EventGoalWizard from '../../../../../app/components/goals/EventGoalWizard.vue'

// Resolve keys against the English messages.
vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  const messages: Record<string, Record<string, string>> = {
    events: (await import('../../../../../app/i18n/en/events.json')).default,
    goals: (await import('../../../../../app/i18n/en/goals.json')).default
  }
  return {
    useTranslate: (ns: string) => ({
      t: ref((key: string, params: Record<string, unknown> = {}) =>
        (messages[ns]?.[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params[name]))
      )
    }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

const fetchMock = vi.fn()
const toast = vi.fn()
vi.mock('@nuxt/ui/runtime/composables/useToast.js', () => ({ useToast: () => ({ add: toast }) }))
const profile = { distanceUnits: 'Kilometers', weightUnits: 'Kilograms' }

vi.mock('../../../../../app/composables/useFormat', () => ({
  formatStoredDay: (date: string) => date.slice(0, 10),
  useFormat: () => ({
    timezone: { value: 'UTC' },
    formatDate: (date: string) => date,
    formatDateUTC: (date: string) => date.slice(0, 10),
    getUserDateFromLocal: (date: string) => new Date(`${date}T00:00:00+09:00`),
    getUserLocalDate: () => new Date('2026-08-10T00:00:00.000Z')
  })
}))

vi.mock('../../../../../app/stores/user', () => ({
  useUserStore: () => ({ profile })
}))

function mountWizard(goalDistance: number) {
  return mount(EventGoalWizard, {
    props: {
      goal: {
        id: 'goal-1',
        type: 'EVENT',
        title: 'Autumn Fondo',
        distance: goalDistance,
        events: [{ id: 'event-1' }]
      }
    },
    global: {
      stubs: {
        UButton: { template: '<button><slot /></button>' },
        UIcon: { template: '<i />' },
        UFormField: { template: '<div><slot name="label" /><slot /><slot name="help" /></div>' },
        UInput: { template: '<input />' },
        UInputNumber: { template: '<input />' },
        USelect: { template: '<select />' },
        UTextarea: { template: '<textarea />' }
      }
    }
  })
}

describe('EventGoalWizard', () => {
  beforeEach(() => {
    fetchMock.mockResolvedValue([
      {
        id: 'event-1',
        title: 'Autumn Fondo',
        date: '2026-10-15T00:00:00.000Z',
        distance: null,
        elevation: null
      }
    ])
    vi.stubGlobal('$fetch', fetchMock)
    toast.mockClear()
    profile.weightUnits = 'Kilograms'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('uses the saved goal distance when the linked event has no distance', async () => {
    const wrapper = mountWizard(42.2)

    await flushPromises()

    expect(wrapper.text()).toContain('42.2 km')
  })

  it('renders a zero saved distance instead of N/A', async () => {
    const wrapper = mountWizard(0)

    await flushPromises()

    expect(wrapper.text()).toContain('0 km')
  })
  it.each([
    {
      name: 'omitted',
      metadata: {},
      distance: undefined,
      elevation: undefined,
      duration: undefined,
      terrain: 'Rolling'
    },
    {
      name: 'zero',
      metadata: { distance: 0, elevation: 0, expectedDuration: 0 },
      distance: 0,
      elevation: 0,
      duration: 0,
      terrain: 'Rolling'
    }
  ])(
    'replaces primary event metadata with $name values in the creation payload',
    async (scenario) => {
      const first = {
        id: 'first',
        title: 'First',
        date: '2026-10-15',
        distance: 100,
        elevation: 2000,
        expectedDuration: 5,
        type: 'Trail',
        terrain: 'Hilly'
      }
      const second = { id: 'second', title: 'Second', date: '2026-10-16', ...scenario.metadata }
      fetchMock.mockResolvedValue([first, second])
      const wrapper = mount(EventGoalWizard, {
        global: {
          stubs: {
            UButton: { template: '<button><slot /></button>' },
            UIcon: true,
            UFormField: { template: '<div><slot name="label" /><slot /></div>' },
            UInput: true,
            UInputNumber: true,
            USelect: true,
            UTextarea: true
          }
        }
      })
      const vm = wrapper.vm as any
      vm.selectType('EVENT')
      await flushPromises()
      vm.toggleUserEvent(first)
      vm.toggleUserEvent(second)
      await vm.saveGoal()
      const payload = fetchMock.mock.calls.find((call) => call[0] === '/api/goals')?.[1].body
      expect(payload).toMatchObject({
        distance: scenario.distance,
        elevation: scenario.elevation,
        duration: scenario.duration,
        terrain: scenario.terrain
      })
      // Nothing was picked, so the event keeps its own race type.
      expect(payload).not.toHaveProperty('eventType')
      // The race itself says how long it is, also after it changes.
      expect(payload.aiContext).toBe('Type: EVENT. Goal: Second and others.')
    }
  )

  describe('goal metric', () => {
    async function saved(goal: Record<string, unknown>) {
      const wrapper = mount(EventGoalWizard, {
        props: { goal: { id: 'goal-1', title: 'Goal', ...goal } },
        global: { stubs: { UButton: true, UIcon: true, UFormField: true } }
      })
      await (wrapper.vm as any).saveGoal()
      return fetchMock.mock.calls.find((call) => call[1]?.method === 'PATCH')?.[1].body
    }

    it('leaves the metric of an edited goal alone', async () => {
      expect(await saved({ type: 'PERFORMANCE', metric: 'FTP (Watts)' })).not.toHaveProperty(
        'metric'
      )
    })

    it('gives a weight goal its metric', async () => {
      expect(await saved({ type: 'BODY_COMPOSITION' })).toMatchObject({ metric: 'weight_kg' })
    })
  })

  describe('race type', () => {
    const stubs = {
      UButton: { template: '<button><slot /></button>' },
      UIcon: true,
      UFormField: { template: '<div><slot name="label" /><slot /></div>' },
      UInput: true,
      UInputNumber: true,
      USelect: true,
      UTextarea: true
    }
    const event = {
      id: 'event-1',
      title: 'City Race',
      date: '2026-10-15',
      type: 'Run',
      subType: 'Marathon'
    }
    const sentBody = (method: string) =>
      fetchMock.mock.calls.find((call) => call[1]?.method === method)?.[1].body

    async function editGoal(goal: Record<string, unknown>) {
      fetchMock.mockResolvedValue([event])
      const wrapper = mount(EventGoalWizard, {
        props: { goal: { id: 'goal-1', type: 'EVENT', title: 'City Race', ...goal } },
        global: { stubs }
      })
      await flushPromises()
      return wrapper
    }

    it('shows pounds and saves kilograms without rounding untouched values', async () => {
      profile.weightUnits = 'Pounds'
      const wrapper = await editGoal({ type: 'BODY_COMPOSITION', startValue: 75, targetValue: 70 })
      expect.soft(wrapper.text()).toContain('Start weight (lb)')
      const inputs = wrapper.findAllComponents({ name: 'UInputNumber' })
      expect(inputs[0]!.props('modelValue')).toBe(165.3)
      inputs[1]!.vm.$emit('update:modelValue', 165)
      await (wrapper.vm as any).saveGoal()
      expect(sentBody('PATCH')).not.toHaveProperty('startValue')
      expect(sentBody('PATCH').targetValue).toBeCloseTo(74.8427, 3)
    })

    it('retries a failed creation under the same id (CW-1428)', async () => {
      const wrapper = mount(EventGoalWizard, { global: { stubs } })
      const vm = wrapper.vm as any
      vm.selectType('CONSISTENCY')
      vm.form.title = 'Routine'
      fetchMock.mockRejectedValueOnce(new Error('offline'))
      await vm.saveGoal()
      fetchMock.mockResolvedValue({ goal: { id: 'saved' } })
      await vm.saveGoal()
      await vm.saveGoal()

      const ids = fetchMock.mock.calls.map(([, options]) => options.body.id)
      expect(ids[0]).toEqual(expect.any(String))
      expect(ids[1]).toBe(ids[0])
      expect(ids[2]).not.toBe(ids[0])
      expect(wrapper.emitted('created')![0]).toEqual([{ id: 'saved' }])
    })

    it('preserves saved wording when changing events', async () => {
      const vm = (await editGoal({ events: [event], title: 'Personal', description: 'Mine' }))
        .vm as any
      vm.toggleUserEvent(event)
      vm.toggleUserEvent(event)
      expect(vm.form).toMatchObject({ title: 'Personal', description: 'Mine' })
    })

    it('allows returning and saving after the linked event was deleted elsewhere', async () => {
      const wrapper = await editGoal({ events: [] })
      const vm = wrapper.vm as any
      vm.step = 2
      await wrapper.vm.$nextTick()
      await wrapper.find('button').trigger('click')
      expect.soft(vm.step).toBe(3)
      vm.form.title = 'Edited'
      await vm.saveGoal()
      expect(sentBody('PATCH')).toMatchObject({ title: 'Edited' })
    })
    it('cannot go back to configuration or save an empty event selection', async () => {
      const wrapper = await editGoal({ events: [event] })
      const vm = wrapper.vm as any
      vm.step = 2
      vm.toggleUserEvent(event)
      await wrapper.vm.$nextTick()
      await wrapper.find('button').trigger('click')
      expect(vm.step).toBe(2)
      await vm.saveGoal()
      expect(sentBody('PATCH')).toBeUndefined()
    })

    it('reports a failed save and leaves the wizard open', async () => {
      const wrapper = await editGoal({ events: [event] })
      fetchMock.mockRejectedValueOnce(new Error('offline'))
      await (wrapper.vm as any).saveGoal()
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
      expect(wrapper.emitted('close')).toBeUndefined()
    })

    it('sends both calendar days as UTC midnight', async () => {
      fetchMock.mockResolvedValue([event])
      const vm = mount(EventGoalWizard, { global: { stubs } }).vm as any
      vm.selectType('EVENT')
      await flushPromises()
      vm.toggleUserEvent(event)
      await vm.saveGoal()
      expect(sentBody('POST')).toMatchObject({
        targetDate: '2026-10-15T00:00:00.000Z',
        eventDate: '2026-10-15T00:00:00.000Z'
      })
    })

    it('names the race whose type is edited when a goal has several races', async () => {
      const second = { ...event, id: 'event-2', title: 'Sunday', subType: 'Running (5k)' }
      fetchMock.mockResolvedValueOnce([event, second])
      const wrapper = await editGoal({ events: [event, second] })
      const selects = () => wrapper.findAllComponents({ name: 'USelect' })
      const race = selects().find((select) =>
        select.props('items')?.some((item: any) => item.value === second.id)
      )
      expect(race).toBeDefined()
      race!.vm.$emit('update:modelValue', second.id)
      await wrapper.vm.$nextTick()
      const type = selects().find((select) => select.props('modelValue') === second.subType)
      type!.vm.$emit('update:modelValue', 'Running (10k)')
      await (wrapper.vm as any).saveGoal()

      expect(sentBody('PATCH')).toMatchObject({
        eventType: 'Running (10k)',
        raceTypeChosen: true,
        raceTypeEventId: second.id
      })
      expect(sentBody('PATCH')).not.toHaveProperty('eventIds')
      expect(sentBody('PATCH')).not.toHaveProperty('eventId')
    })

    it('offers the swim, trail and multisport races available in the event form', async () => {
      const wrapper = await editGoal({ events: [event] })
      const select = wrapper
        .findAllComponents({ name: 'USelect' })
        .find((c: any) => c.props('modelValue') === 'Marathon')!
      expect(select.props('items').map((item: any) => item.value)).toEqual(
        expect.arrayContaining(['Pool Race', 'Open Water', 'Trail Run', 'Duathlon', 'Aquathlon'])
      )
    })

    it('sends the newly picked race type when editing', async () => {
      const wrapper = await editGoal({ events: [event] })
      const select = wrapper
        .findAllComponents({ name: 'USelect' })
        .find((c: any) => c.props('modelValue') === 'Marathon')!
      select.vm.$emit('update:modelValue', 'Half Marathon')
      await (wrapper.vm as any).saveGoal()

      expect(sentBody('PATCH')).toMatchObject({
        eventType: 'Half Marathon',
        raceTypeChosen: true,
        raceTypeEventId: 'event-1'
      })
      // These would link the goal to its old race again
      expect(sentBody('PATCH')).not.toHaveProperty('eventIds')
      expect(sentBody('PATCH')).not.toHaveProperty('eventId')
    })

    it.each([
      ['a goal whose event has a race type', { events: [event] }],
      ['an older goal without one', { events: [{ id: 'event-1' }] }]
    ])('leaves the race type alone when editing %s without picking one', async (_, goal) => {
      const wrapper = await editGoal(goal)
      await (wrapper.vm as any).saveGoal()

      expect(sentBody('PATCH')).not.toHaveProperty('eventType')
      expect(sentBody('PATCH')).not.toHaveProperty('aiContext')
    })

    it('sends the race type picked while creating, with the event it belongs to', async () => {
      fetchMock.mockResolvedValue([event])
      const wrapper = mount(EventGoalWizard, { global: { stubs } })
      const vm = wrapper.vm as any
      vm.selectType('EVENT')
      await flushPromises()
      vm.toggleUserEvent(event)
      vm.step = 3
      await wrapper.vm.$nextTick()
      const select = wrapper
        .findAllComponents({ name: 'USelect' })
        .find((c: any) => c.props('modelValue') === 'Marathon')!
      select.vm.$emit('update:modelValue', 'Half Marathon')
      await vm.saveGoal()

      expect(sentBody('POST').eventType).toBe('Half Marathon')
      expect(sentBody('POST').raceTypeChosen).toBe(true)
      expect(sentBody('POST').eventId).toBe('event-1')
    })
  })

  describe('saving what the athlete entered', () => {
    const stubs = { UButton: true, UIcon: true, UFormField: true, UInput: true, USelect: true }
    const body = (method: string) =>
      fetchMock.mock.calls.find((call) => call[1]?.method === method)?.[1].body
    const performance = {
      id: 'goal-1',
      type: 'PERFORMANCE',
      title: 'VO2',
      metric: 'VO2 Max',
      startValue: 45,
      currentValue: 45,
      targetValue: 55,
      targetDate: '2026-10-01T00:00:00.000Z'
    }
    const edit = () =>
      mount(EventGoalWizard, { props: { goal: performance }, global: { stubs } }).vm as any

    it('saves an edited current value without moving the starting value', async () => {
      const vm = edit()
      vm.performanceValue = 50
      await vm.saveGoal()

      expect(body('PATCH')).toEqual({ currentValue: 50 })
    })

    const open = (goal: object, liveValues?: object) =>
      mount(EventGoalWizard, { props: { goal, liveValues }, global: { stubs } }).vm as any

    it('sends only what was changed, so that another tab keeps its target', async () => {
      const vm = edit()
      vm.form.title = 'VO2 spring'
      await vm.saveGoal()

      expect(Object.keys(body('PATCH')).sort()).toEqual(['aiContext', 'title'])
    })

    it('sends a value set back after a save whose answer was lost', async () => {
      const vm = edit()
      vm.form.targetValue = 60
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await vm.saveGoal()
      vm.form.targetValue = 55
      await vm.saveGoal()

      const patches = fetchMock.mock.calls.filter((call) => call[1]?.method === 'PATCH')
      expect(patches.map((call) => call[1].body)).toEqual([
        { targetValue: 60 },
        { targetValue: 55 }
      ])
    })

    it('sends the target along with another metric', async () => {
      const vm = edit()
      vm.form.metric = 'Bench press'
      await vm.saveGoal()

      expect(body('PATCH')).toMatchObject({ metric: 'Bench press', targetValue: 55 })
      expect(body('PATCH')).toHaveProperty('startValue')
    })

    it('takes no typing while it saves', async () => {
      fetchMock.mockReturnValue(new Promise(() => {}))
      const wrapper = mount(EventGoalWizard, { props: { goal: performance }, global: { stubs } })
      expect(wrapper.find('[inert]:not([inert="false"])').exists()).toBe(false)

      void (wrapper.vm as any).saveGoal()
      await flushPromises()

      expect(wrapper.find('[inert]:not([inert="false"])').exists()).toBe(true)
    })

    it('saves body fat progress without moving the starting value', async () => {
      const vm = open({
        ...performance,
        type: 'BODY_COMPOSITION',
        metric: 'body_fat',
        startValue: 20,
        currentValue: 20,
        targetValue: 15
      })
      vm.bodyValue = 18
      await vm.saveGoal()

      expect(body('PATCH')).toEqual({ currentValue: 18 })
    })

    it('starts anew from the profile when the metric becomes FTP', async () => {
      const vm = open(performance, { ftp: 200 })
      vm.form.metric = 'FTP (Watts)'
      vm.resetValuesOfOtherMetric()
      vm.form.targetValue = 250
      await vm.saveGoal()

      expect(body('PATCH')).toMatchObject({ startValue: 200, currentValue: 200, targetValue: 250 })
    })

    it('forgets the old values under another metric and has them back with the old one', async () => {
      const vm = open(performance)
      vm.form.metric = 'Max Heart Rate'
      vm.resetValuesOfOtherMetric()
      expect(vm.performanceValue).toBeUndefined()
      vm.form.metric = 'VO2 Max'
      vm.resetValuesOfOtherMetric()
      expect(vm.performanceValue).toBe(45)
      vm.form.metric = 'Max Heart Rate'
      vm.resetValuesOfOtherMetric()
      vm.performanceValue = 180
      await vm.saveGoal()

      expect(body('PATCH')).toMatchObject({ startValue: 180, currentValue: 180 })
    })

    it('leaves an untouched current value and event links out', async () => {
      await edit().saveGoal()

      expect(body('PATCH')).not.toHaveProperty('currentValue')
      expect(body('PATCH')).not.toHaveProperty('eventIds')
    })

    it('clears a removed deadline', async () => {
      const vm = edit()
      vm.form.targetDate = ''
      await vm.saveGoal()

      expect(body('PATCH').targetDate).toBeNull()
    })

    it('drops the picked race when the goal type changes', async () => {
      const race = { id: 'race', title: 'Race', date: '2026-10-15' }
      fetchMock.mockResolvedValue([race])
      const vm = mount(EventGoalWizard, { global: { stubs } }).vm as any
      vm.selectType('EVENT')
      await flushPromises()
      vm.toggleUserEvent(race)
      vm.selectType('BODY_COMPOSITION')
      expect(vm.form.title).toBe('')
      vm.form.title = 'Race weight'
      await vm.saveGoal()

      expect(body('POST')).not.toHaveProperty('eventIds')
      expect(body('POST')).not.toHaveProperty('eventId')
      expect(body('POST').targetDate).toBeUndefined()
      expect(body('POST').title).toBe('Race weight')
    })

    it('takes the deadline from the new race after the first one was deselected', async () => {
      const first = { id: 'first', title: 'First', date: '2026-10-15' }
      const second = { id: 'second', title: 'Second', date: '2026-11-20' }
      fetchMock.mockResolvedValue([first, second])
      const vm = mount(EventGoalWizard, { global: { stubs } }).vm as any
      vm.selectType('EVENT')
      await flushPromises()
      vm.toggleUserEvent(first)
      vm.toggleUserEvent(first)
      vm.toggleUserEvent(second)

      expect(vm.form.targetDate).toBe('2026-11-20')
    })

    it('keeps a suggested event goal while its event is picked', async () => {
      const race = { id: 'race', title: 'Spring Race', date: '2026-10-15' }
      fetchMock.mockResolvedValue([race])
      const vm = mount(EventGoalWizard, {
        props: {
          prefill: {
            title: 'Peak in spring',
            description: 'Build',
            priority: 'HIGH',
            metric: '5k_time_seconds',
            currentValue: 1500,
            targetValue: 1350
          }
        },
        global: { stubs }
      }).vm as any
      await flushPromises()
      expect(vm.step).toBe(2)
      vm.toggleUserEvent(race)
      await vm.saveGoal()

      expect(body('POST')).toMatchObject({
        type: 'EVENT',
        title: 'Peak in spring',
        description: 'Build',
        priority: 'HIGH',
        metric: '5k_time_seconds',
        startValue: 1500,
        targetValue: 1350,
        eventIds: ['race']
      })
    })

    describe('when the current value follows the profile', () => {
      const slots = { template: '<div><slot name="label" /><slot /><slot name="help" /></div>' }
      const open = (goal: Record<string, unknown> | undefined, liveValues?: any) =>
        mount(EventGoalWizard, {
          props: { goal, liveValues },
          global: {
            stubs: {
              ...stubs,
              UFormField: slots,
              UInputNumber: true,
              UTextarea: true,
              UButton: {
                props: ['to'],
                template: '<a v-if="to" :href="to"><slot /></a><button v-else />'
              }
            }
          }
        })
      const shown = (wrapper: any) =>
        wrapper
          .findAllComponents({ name: 'UInput' })
          .map((input: any) => input.props('modelValue'))
          .filter((value: any) => / (W|kg)$/.test(value))
      const live = { ftp: 250, weight: 72.4 }

      it.each([
        ['FTP (Watts)', '250 W', '/profile/settings?tab=sports'],
        ['weight_kg', '72.4 kg', '/profile/settings?tab=basic']
      ])('shows %s read-only with the way to its setting', (metric, text, path) => {
        const wrapper = open({ ...performance, metric }, live)

        expect(shown(wrapper)).toEqual([text])
        expect(wrapper.find(`a[href="${path}"]`).exists()).toBe(true)
      })

      it.each([
        ['another metric', 'VO2 Max', live],
        ['a profile without FTP', 'FTP (Watts)', { ftp: null, weight: 72.4 }]
      ])('keeps the field editable for %s', (_name, metric, liveValues) => {
        const wrapper = open({ ...performance, metric }, liveValues)

        expect(shown(wrapper)).toEqual([])
        expect(wrapper.find('a').exists()).toBe(false)
      })

      it('starts a new goal from the live value', async () => {
        const wrapper = open(undefined, live)
        const vm = wrapper.vm as any
        vm.selectType('PERFORMANCE')
        Object.assign(vm.form, { title: 'More power', metric: 'FTP (Watts)' })
        await vm.saveGoal()

        expect(body('POST')).toMatchObject({ startValue: 250 })
      })
    })
  })

  describe('deadline and phase of an event goal', () => {
    const stubs = { UButton: true, UIcon: true, UFormField: true, UInput: true, USelect: true }
    const aRace = { id: 'a', title: 'A race', date: '2026-10-25' }
    const bRace = { id: 'b', title: 'B race', date: '2026-09-20' }

    async function create() {
      fetchMock.mockResolvedValue([aRace, bRace])
      const vm = mount(EventGoalWizard, { global: { stubs } }).vm as any
      vm.selectType('EVENT')
      await flushPromises()
      return vm
    }

    it('lists past events after those to come', async () => {
      const past = { id: 'p', title: 'Past race', date: '2026-08-09' }
      const running = { id: 'r', title: 'Tour', date: '2026-08-08', endDate: '2026-08-10' }
      const vm = await create()
      vm.userEvents = [running, past, bRace, aRace]

      expect(vm.eventSections).toEqual([
        { title: 'Your upcoming events', events: [running, bRace, aRace] },
        { title: 'Past events', events: [past] }
      ])
    })

    it('offers to try again when the events cannot be loaded', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([aRace])
      const wrapper = mount(EventGoalWizard, { global: { stubs } })
      const vm = wrapper.vm as any
      vm.selectType('EVENT')
      await flushPromises()
      expect(wrapper.find('[role="alert"]').text()).toContain('Failed to load events')
      expect(wrapper.text()).not.toContain('No events found')

      await vm.fetchUserEvents()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('A race')
    })

    const sentPatch = () =>
      fetchMock.mock.calls.find((call) => call[1]?.method === 'PATCH')![1].body
    async function edit(goal: object) {
      fetchMock.mockResolvedValue([aRace, bRace])
      const saved = { id: 'goal-1', type: 'EVENT', title: 'Race', ...goal }
      const vm = mount(EventGoalWizard, { props: { goal: saved }, global: { stubs } }).vm as any
      await flushPromises()
      return vm
    }

    it('leaves an untouched deadline and race out, which may have changed since', async () => {
      const vm = await edit({ targetDate: '2026-10-25T00:00:00.000Z', events: [aRace] })
      vm.form.priority = 'LOW'
      await vm.saveGoal()

      expect(sentPatch().priority).toBe('LOW')
      for (const field of ['targetDate', 'eventId', 'eventIds']) {
        expect(sentPatch()).not.toHaveProperty(field)
      }
    })

    it('sends a changed deadline and changed races', async () => {
      const vm = await edit({ targetDate: '2026-10-25T00:00:00.000Z', events: [aRace] })
      vm.toggleUserEvent(aRace)
      vm.toggleUserEvent(bRace)
      await vm.saveGoal()

      expect(sentPatch()).toMatchObject({
        eventIds: ['b'],
        targetDate: '2026-09-20T00:00:00.000Z'
      })
    })

    it('replaces the deadline that was kept from a deleted race', async () => {
      const vm = await edit({ targetDate: '2026-08-30T00:00:00.000Z', events: [] })
      vm.toggleUserEvent(aRace)

      expect(vm.form.targetDate).toBe('2026-10-25')
    })

    it('takes the deadline from the latest selected event, not the last selection', async () => {
      const vm = await create()
      vm.toggleUserEvent(aRace)
      vm.toggleUserEvent(bRace)
      expect(vm.form.targetDate).toBe('2026-10-25')

      vm.toggleUserEvent(aRace)
      expect(vm.form.targetDate).toBe('2026-09-20')
    })

    it('updates generated wording independently of typed wording', async () => {
      const vm = await create()
      vm.toggleUserEvent(bRace)
      vm.form.title = 'Mine'
      vm.toggleUserEvent(aRace)
      expect(vm.form.title).toBe('Mine')
      vm.form.description = 'Custom'
      vm.toggleUserEvent(aRace)
      expect(vm.form.description).toBe('Custom')
    })

    it('keeps a typed deadline when the selection changes', async () => {
      const vm = await create()
      vm.toggleUserEvent(bRace)
      vm.form.targetDate = '2026-11-01'
      vm.toggleUserEvent(aRace)

      expect(vm.form.targetDate).toBe('2026-11-01')
    })

    it('saves no phase preference that nobody chose', async () => {
      const vm = await create()
      vm.toggleUserEvent(aRace)
      await vm.saveGoal()

      const sent = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST')![1].body
      expect(sent.aiContext).not.toContain('Phase Preference')
      expect(sent.phase).toBeUndefined()
    })
  })

  describe('a weight goal', () => {
    const stubs = { UButton: true, UIcon: true, UInput: true, USelect: true, UInputNumber: true }
    const fieldStub = { props: ['error'], template: '<div><p>{{ error }}</p><slot /></div>' }
    const open = (goal?: Record<string, unknown>) =>
      mount(EventGoalWizard, {
        props: { goal },
        global: { stubs: { ...stubs, UFormField: fieldStub, UTextarea: true } }
      })
    const sent = () => fetchMock.mock.calls.at(-1)![1].body
    const saved = {
      id: 'goal-1',
      type: 'BODY_COMPOSITION',
      title: 'Race weight',
      metric: 'weight_kg',
      startValue: 80.03,
      targetValue: 75
    }

    afterEach(() => {
      profile.weightUnits = 'Kilograms'
      toast.mockReset()
    })

    it('takes pounds and stores kilograms', async () => {
      profile.weightUnits = 'Pounds'
      const vm = open().vm as any
      vm.selectType('BODY_COMPOSITION')
      vm.form.title = ' Race weight '
      Object.assign(vm, { startWeight: 180, targetWeight: 170 })
      await vm.saveGoal()

      expect(sent().title).toBe('Race weight')
      expect(sent().startValue).toBeCloseTo(81.65, 2)
      expect(sent().targetValue).toBeCloseTo(77.11, 2)
    })

    it('clears a saved value with its field', async () => {
      const vm = open(saved).vm as any
      vm.startWeight = null
      await vm.saveGoal()

      expect(sent()).toEqual({ startValue: null })
    })

    it('says what is wrong instead of saving', async () => {
      const wrapper = open()
      const vm = wrapper.vm as any
      vm.selectType('BODY_COMPOSITION')
      Object.assign(vm.form, { title: '  ', targetValue: -5, targetDate: '2019-05-01' })
      await vm.saveGoal()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain('Enter a title for the goal.')
      expect(wrapper.text()).toContain('The deadline must not be in the past.')
      expect(wrapper.text()).toContain('Enter a value between 20 kg and 350 kg.')
    })

    it('does not hold up an old goal for values that were not touched', async () => {
      const vm = open({ ...saved, targetValue: -5, targetDate: '2019-05-01T00:00:00.000Z' })
        .vm as any
      await vm.saveGoal()

      expect(sent()).toEqual({})
    })

    it('tells when saving failed', async () => {
      fetchMock.mockRejectedValue(new Error('down'))
      await (open(saved).vm as any).saveGoal()

      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Could not save the goal' })
      )
    })
  })
})
