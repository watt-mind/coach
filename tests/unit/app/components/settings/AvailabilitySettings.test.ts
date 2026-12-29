// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'

import AvailabilitySettings from '../../../../../app/components/settings/AvailabilitySettings.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string) => key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) })
  }
})

const windows = { morning: true, afternoon: false, evening: true }
const access = { gymAccess: true, bikeAccess: false, indoorOnly: true }
const slot = { id: 's1', name: 'Ride', startTime: '13:00', duration: 60, activityTypes: ['Ride'] }

const stored = [
  // boolean-only record
  { dayOfWeek: 1, ...windows, ...access, slots: null },
  { dayOfWeek: 2, ...windows, ...access, slots: [slot] },
  // all-false rest day
  { dayOfWeek: 3, morning: false, afternoon: false, evening: false, slots: [] }
]
const wholeWeek = [...stored, ...[4, 5, 6, 0].map((dayOfWeek) => ({ dayOfWeek, slots: [] }))]

async function mount(initialAvailability: any[] = stored) {
  const wrapper = await mountSuspended(AvailabilitySettings, {
    props: { initialAvailability: structuredClone(initialAvailability) },
    global: { stubs: { UTooltip: true, UDropdownMenu: true, USelectMenu: true } }
  })
  const vm = wrapper.vm as any
  const day = (dayOfWeek: number) =>
    vm.$.setupState.availability.find((d: any) => d.dayOfWeek === dayOfWeek)
  const save = () => {
    const saved = vm.$.setupState.getAvailability()
    return (dayOfWeek: number) => saved.find((d: any) => d.dayOfWeek === dayOfWeek)
  }
  const emitted = () => {
    vm.$.setupState.save()
    return wrapper.emitted('save')?.at(-1)?.[0]
  }
  return { wrapper, setup: vm.$.setupState, day, save, emitted }
}

describe('AvailabilitySettings save', () => {
  it('uses the selected template label as the new session name', async () => {
    const { wrapper, save } = await mount([])
    const menu = wrapper.findComponent({ name: 'UDropdownMenu' })
    const morningRun = (menu.props('items') as any)[0][1]
    morningRun.onSelect()
    expect(save()(1).slots[0].name).toBe(morningRun.label)
  })

  it('names the times of a day without sessions instead of calling it a rest day', async () => {
    const { wrapper } = await mount([stored[0]!, stored[2]!])
    const text = wrapper.text()

    expect(text).toContain('availability_time_morning, availability_time_evening')
    // The other six days
    expect(text.split('availability_rest_day')).toHaveLength(7)
  })

  it('keeps the flags of untouched days without slots and derives the others', async () => {
    const { save } = await mount()
    const saved = save()

    expect(saved(1)).toMatchObject({ ...windows, ...access })
    expect(saved(2)).toMatchObject({
      morning: false,
      afternoon: true,
      evening: false,
      gymAccess: false,
      bikeAccess: true
    })
    expect(saved(3)).toMatchObject({ morning: false, afternoon: false, evening: false })
  })

  it('makes a rest day when the last slot is removed or a day is cleared', async () => {
    const { setup, day, save } = await mount()
    setup.removeSlot(day(2), 0)
    setup.clearDay(day(1))
    const saved = save()

    for (const dayOfWeek of [1, 2]) {
      expect(saved(dayOfWeek)).toMatchObject({
        morning: false,
        afternoon: false,
        evening: false,
        gymAccess: false,
        bikeAccess: false,
        indoorOnly: false,
        slots: []
      })
    }
  })

  it('saves only the days that were edited', async () => {
    const { day, emitted } = await mount(wholeWeek)
    expect(emitted()).toEqual([])
    day(2).slots[0].startTime = '08:00'
    expect(emitted()).toEqual([expect.objectContaining({ dayOfWeek: 2, morning: true })])
  })

  it('stores the rest days shown to a new athlete with the first edited day', async () => {
    const { setup, day, emitted } = await mount([])
    setup.addSlot(day(1))

    const saved = emitted() as any[]
    expect(saved.map((entry) => entry.dayOfWeek)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(saved[0].isNew).toBeUndefined()
    for (const restDay of saved.slice(1)) {
      expect(restDay).toMatchObject({ slots: [], morning: false, isNew: true })
    }
  })

  it('stores the rest days shown when a new athlete saves the week as it is', async () => {
    const { emitted } = await mount([])
    const saved = emitted() as any[]

    expect(saved.map((entry) => entry.dayOfWeek)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(saved.every((entry) => entry.isNew && entry.slots.length === 0)).toBe(true)
  })

  it.each([{ duration: 0 }, { duration: '' }, { startTime: '' }])(
    'does not save a session with %j',
    async (change) => {
      const { day, emitted } = await mount()
      Object.assign(day(2).slots[0], change)
      expect(emitted()).toBeUndefined()
    }
  )

  it('copies the flags of a day without slots to the weekdays', async () => {
    const { setup, day, save } = await mount()
    setup.copyToWeekdays(day(1))

    expect(save()(2)).toMatchObject({ ...windows, ...access, slots: [] })
  })
})

describe('AvailabilitySettings while saving', () => {
  it('takes no input, which the reload would discard', async () => {
    const { wrapper } = await mount()
    expect(wrapper.attributes('inert')).toBeUndefined()

    await wrapper.setProps({ loading: true })
    expect(wrapper.attributes('inert')).toBeDefined()

    await wrapper.setProps({ loading: false })
    expect(wrapper.attributes('inert')).toBeUndefined()
  })
})

describe('AvailabilitySettings access that no activity names', () => {
  // As the chat saves it: access without an activity that says so, and slots without an ID
  const run = {
    name: 'Morning Run',
    startTime: '07:00',
    duration: 60,
    activityTypes: ['Run'],
    gymAccess: true,
    bikeAccess: false
  }
  const gym = {
    id: 'g',
    name: 'Gym',
    startTime: '17:00',
    duration: 60,
    activityTypes: ['Gym'],
    gymAccess: true,
    bikeAccess: true
  }
  const ride = { ...gym, id: 'r', name: 'Ride', activityTypes: ['Ride'], gymAccess: false }
  const week = (slots: any[], flags: object) => [{ dayOfWeek: 1, slots, ...flags }]

  it('stays when only the time changes', async () => {
    const { day, emitted } = await mount(week([run], { gymAccess: true, bikeAccess: false }))
    day(1).slots[0].startTime = '08:00'

    expect((emitted() as any[])[0]).toMatchObject({ gymAccess: true, bikeAccess: false })
  })

  it('goes off when the athlete takes the activity off the session', async () => {
    const flags = { gymAccess: true, bikeAccess: true }
    const { day, emitted } = await mount(week([gym, ride], flags))
    day(1).slots[0].activityTypes = ['Run']
    day(1).slots[1].activityTypes = ['Run']

    const saved = (emitted() as any[])[0]
    expect(saved).toMatchObject({ gymAccess: false, bikeAccess: false })
    expect(saved.slots[0]).toMatchObject({ gymAccess: false })
    expect(saved.slots[1]).toMatchObject({ bikeAccess: false })
  })

  it('goes off when the athlete removes the session with the activity', async () => {
    const custom = { ...gym, id: 'c', activityTypes: [], gymAccess: false }
    const { setup, day, emitted } = await mount(
      week([ride, custom], { gymAccess: false, bikeAccess: true })
    )
    setup.removeSlot(day(1), 0)

    expect((emitted() as any[])[0]).toMatchObject({ gymAccess: false, bikeAccess: false })
  })
})
