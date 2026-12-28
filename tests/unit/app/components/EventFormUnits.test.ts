// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import EventForm from '../../../../app/components/events/EventForm.vue'

// Resolve keys against the English messages.
vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  const messages: Record<string, Record<string, string>> = {
    events: (await import('../../../../app/i18n/en/events.json')).default,
    goals: (await import('../../../../app/i18n/en/goals.json')).default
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

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: toast }))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-08-10T00:00:00.000Z'),
  // West of UTC, where the event's UTC midnight is still the day before.
  timezone: { value: 'America/New_York' },
  formatUserDate: () => '2026-10-14'
}))
mockNuxtImport('useUserStore', () => () => ({ profile: { distanceUnits: 'Miles' } }))

afterEach(() => vi.unstubAllGlobals())

describe('EventForm with miles', () => {
  it('writes no sport or terrain into an event that has none', async () => {
    const fetchMock = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = mount(EventForm, {
      props: {
        initialData: {
          id: 'event-1',
          title: 'Alps tour',
          date: '2026-10-15T00:00:00.000Z',
          type: null,
          subType: null,
          terrain: null
        }
      },
      global: {
        stubs: {
          UForm: { template: '<form @submit.prevent="$emit(\'submit\')"><slot /></form>' },
          UFormField: true,
          UButton: true
        }
      }
    })

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    const body = fetchMock.mock.calls.find((call) => call[0] === '/api/events/event-1')?.[1].body
    expect(body.title).toBe('Alps tour')
    expect([body.type, body.subType, body.terrain]).toEqual([undefined, undefined, undefined])
  })

  it('shows miles and feet and saves an untouched event unchanged', async () => {
    const fetchMock = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = mount(EventForm, {
      props: {
        initialData: {
          id: 'event-1',
          title: 'Autumn Fondo',
          date: '2026-10-15T00:00:00.000Z',
          endDate: '2026-10-17T00:00:00.000Z',
          distance: 100,
          elevation: 1000
        }
      },
      global: {
        stubs: {
          UForm: { template: '<form @submit.prevent="$emit(\'submit\')"><slot /></form>' },
          UFormField: { props: ['label'], template: '<div>{{ label }}<slot /></div>' },
          UInput: true,
          UInputNumber: { props: ['modelValue'], template: '<output>{{ modelValue }}</output>' },
          USelect: true,
          UCheckbox: true,
          UTextarea: true,
          UButton: true
        }
      }
    })

    expect(wrapper.text()).toContain('Distance (mi)62.14')
    expect(wrapper.text()).toContain('Elevation (ft)3281')

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    const body = fetchMock.mock.calls.find((call) => call[0] === '/api/events/event-1')?.[1].body
    expect(body).toMatchObject({
      distance: 100,
      elevation: 1000,
      date: '2026-10-15T00:00:00.000Z',
      endDate: '2026-10-17'
    })
  })

  it('saves an event without a priority, also when the event had none', async () => {
    const fetchMock = vi.fn().mockResolvedValue([])
    vi.stubGlobal('$fetch', fetchMock)
    const wrapper = mount(EventForm, {
      props: {
        initialData: {
          id: 'event-1',
          title: 'Autumn Fondo',
          date: '2026-10-15T00:00:00.000Z',
          priority: null
        }
      },
      global: {
        stubs: {
          UForm: { template: '<form @submit.prevent="$emit(\'submit\')"><slot /></form>' },
          UFormField: { props: ['name'], template: '<div :data-name="name"><slot /></div>' },
          UInput: true,
          UInputNumber: true,
          USelect: { props: ['modelValue'], template: '<output>{{ modelValue }}</output>' },
          UCheckbox: true,
          UTextarea: true,
          UButton: true
        }
      }
    })
    expect(wrapper.find('[data-name="priority"]').text()).toBe('NONE')

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    const body = fetchMock.mock.calls.find((call) => call[0] === '/api/events/event-1')?.[1].body
    expect(body.priority).toBeNull()
  })

  it('keeps decimals of the distance when the field loses focus', async () => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = mount(EventForm, {
      props: { initialData: { id: 'event-1', date: '2026-10-15T00:00:00.000Z', distance: 100 } },
      global: {
        stubs: {
          UForm: { template: '<form><slot /></form>' },
          UFormField: { props: ['label'], template: '<div :data-label="label"><slot /></div>' },
          UInput: true,
          USelect: true,
          UCheckbox: true,
          UTextarea: true,
          UButton: true
        }
      }
    })
    const input = wrapper.find<HTMLInputElement>('[data-label="Distance (mi)"] input')
    expect(input.element.value).toBe('62.14')

    await input.trigger('blur')
    expect(input.element.value).toBe('62.14')

    await input.setValue('26.2')
    await input.trigger('blur')
    expect(input.element.value).toBe('26.2')
  })

  const submit = async (initialData: any, answer: () => Promise<unknown>) => {
    const fetchMock = vi.fn(async (_url: string, options?: any) => (options ? answer() : []))
    vi.stubGlobal('$fetch', fetchMock)
    const stubs = Object.fromEntries(
      ['UFormField', 'UInput', 'UInputNumber', 'USelect', 'UCheckbox', 'UTextarea', 'UButton'].map(
        (name) => [name, true]
      )
    )
    const wrapper = mount(EventForm, {
      props: { initialData },
      global: {
        stubs: {
          ...stubs,
          UForm: { template: '<form @submit.prevent="$emit(\'submit\')"><slot /></form>' }
        }
      }
    })
    for (let i = 0; i < 2; i++) {
      await wrapper.find('form').trigger('submit')
      await flushPromises()
    }
    return fetchMock.mock.calls.filter(([, options]) => options).map(([, { body }]) => body)
  }

  it('sends the version it was filled from, so that a newer one is not overwritten', async () => {
    const updatedAt = '2026-08-01T10:00:00.123Z'
    const event = { id: 'event-1', title: 'Race', date: '2026-10-15T00:00:00.000Z', updatedAt }
    const [body] = await submit(event, async () => ({}))
    expect(body.updatedAt).toBe(updatedAt)
  })

  describe('when the event was changed in the meantime', () => {
    const seen = {
      id: 'event-1',
      title: 'Race',
      city: 'Graz',
      type: 'Ride',
      subType: 'gran_fondo',
      date: '2026-10-15T00:00:00.000Z',
      goals: [{ id: 'a' }, { id: 'b' }],
      updatedAt: '2026-08-01T10:00:00.000Z'
    }

    async function saveOverChange(stored: any, typed: object) {
      toast.mockReset()
      const puts: any[] = []
      vi.stubGlobal(
        '$fetch',
        vi.fn(async (url: string, options?: any) => {
          if (url === '/api/goals') return []
          if (!options) return stored
          puts.push(options.body)
          if (options.body.updatedAt !== stored.updatedAt) {
            throw Object.assign(new Error('changed'), { statusCode: 409 })
          }
          return {}
        })
      )
      const wrapper = mount(EventForm, {
        props: { initialData: seen },
        global: { stubs: { UForm: { template: '<form />' } } }
      })
      const vm = wrapper.vm as any
      Object.assign(vm.state, typed)
      await vm.onSubmit()
      return { wrapper, vm, puts }
    }

    it('keeps the typed text, takes over the other changes and saves at the next try', async () => {
      const stored = {
        ...seen,
        city: 'Wien',
        type: 'Run',
        subType: 'city_run',
        updatedAt: '2026-08-02T10:00:00.000Z'
      }
      const { wrapper, vm, puts } = await saveOverChange(stored, { title: 'My race' })

      expect(wrapper.emitted('success')).toBeUndefined()
      expect(vm.state).toMatchObject({ title: 'My race', city: 'Wien', subType: 'city_run' })
      expect(toast.mock.calls[0]![0].title).toMatch(/Your entries are still here/)

      await vm.onSubmit()
      expect(puts[1]).toMatchObject({ title: 'My race', city: 'Wien', updatedAt: stored.updatedAt })
      expect(wrapper.emitted('success')).toHaveLength(1)
    })

    it('counts its own change as saved when only the answer was lost', async () => {
      const stored = {
        ...seen,
        title: 'My race',
        goals: [{ id: 'b' }, { id: 'a' }],
        updatedAt: '2026-08-02T10:00:00.000Z'
      }
      const { wrapper } = await saveOverChange(stored, { title: 'My race' })

      expect(wrapper.emitted('success')).toHaveLength(1)
      expect(toast).not.toHaveBeenCalled()
    })
  })

  it('sends a new event again with the same id after a lost answer', async () => {
    const [first, second] = await submit(undefined, () => Promise.reject(new Error('offline')))
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(second.id).toBe(first.id)
  })
})
