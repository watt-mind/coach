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

mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-08-10T00:00:00.000Z'),
  // West of UTC, where the event's UTC midnight is still the day before.
  timezone: { value: 'America/New_York' },
  formatUserDate: () => '2026-10-14'
}))
mockNuxtImport('useUserStore', () => () => ({ profile: { distanceUnits: 'Miles' } }))

afterEach(() => vi.unstubAllGlobals())

describe('EventForm with miles', () => {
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
})
