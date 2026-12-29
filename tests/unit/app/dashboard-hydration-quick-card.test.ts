// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardHydrationQuickCard from '../../../app/components/dashboard/HydrationQuickCard.vue'
import en from '../../../app/i18n/en/dashboard.json'

vi.mock('@tolgee/vue', () => {
  const translate = (key: string, params: Record<string, unknown> = {}) =>
    String((en as Record<string, unknown>)[key]).replace(/\{(\w+)\}/g, (_, name) =>
      String(params[name])
    )
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

const today = vi.hoisted(() => ({ date: '2026-03-31' }))
vi.mock('../../../app/composables/useFormat', () => ({
  useFormat: () => ({
    getUserLocalDate: () => new Date(`${today.date}T00:00:00Z`),
    formatDateUTC: (date: Date) => date.toISOString().slice(0, 10)
  })
}))

const fetchMock = vi.fn()

describe('DashboardHydrationQuickCard', () => {
  beforeEach(() => {
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    today.date = '2026-03-31'
    fetchMock.mockReset()
    vi.unstubAllGlobals()
  })

  it('does not call the target reached before it is', () => {
    const wrapper = mount(DashboardHydrationQuickCard, {
      props: { settings: {}, date: '2026-03-31', nutrition: { waterMl: 1990 } },
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /></div>' },
          UBadge: { template: '<span><slot /></span>' },
          UButton: {
            props: ['disabled', 'loading'],
            template:
              '<button :disabled="disabled" :data-loading="loading" @click="$emit(\'click\')"><slot /></button>'
          },
          UIcon: { template: '<i />' },
          USkeleton: { template: '<div />' }
        }
      }
    })

    expect(wrapper.text()).toContain('99%')
    expect(wrapper.text()).not.toContain(en.hydration_card_target_reached)
  })

  it('renders hydration totals with fallback target when no plan is present', () => {
    const wrapper = mount(DashboardHydrationQuickCard, {
      props: {
        settings: {},
        date: '2026-03-31',
        showHeader: true,
        nutrition: {
          waterMl: 0
        }
      },
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /></div>' },
          UBadge: { template: '<span><slot /></span>' },
          UButton: {
            props: ['disabled', 'loading'],
            template:
              '<button :disabled="disabled" :data-loading="loading" @click="$emit(\'click\')"><slot /></button>'
          },
          UIcon: { template: '<i />' },
          USkeleton: { template: '<div />' }
        }
      }
    })

    expect(wrapper.text()).toContain('0.0 L')
    expect(wrapper.text()).toContain('of 2.0 L target')
    expect(wrapper.text()).toContain('+250 ml')
    expect(wrapper.text()).toContain('+500 ml')
    expect(wrapper.text()).toContain('+750 ml')
  })

  it('sends a drink again under the same id until it is known to be saved (CW-1428)', async () => {
    const wrapper = mount(DashboardHydrationQuickCard, {
      props: { settings: {}, date: '2026-03-31', nutrition: { waterMl: 500 } },
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /></div>' },
          UBadge: true,
          UButton: { template: `<button @click="$emit('click')"><slot /></button>` },
          UIcon: true,
          USkeleton: true
        }
      }
    })
    const add = async (label: string) => {
      const button = wrapper.findAll('button').find((b) => b.text().includes(label))
      await button!.trigger('click')
      await flushPromises()
      return fetchMock.mock.lastCall![1].body.id
    }
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const first = await add('+250 ml')
    expect(await add('+250 ml')).toBe(first)
    expect(await add('+500 ml')).not.toBe(first)

    // A total from an earlier drink's refresh says nothing about this one (CW-1525)
    const lost = await add('+250 ml')
    await wrapper.setProps({ nutrition: { waterMl: 750 } })
    expect(await add('+250 ml')).toBe(lost)

    // The page has loaded the lost drink, so the next one is another drink
    await wrapper.setProps({ nutrition: { waterMl: 1000, snacks: [{ id: lost }] } })
    fetchMock.mockResolvedValue({ success: true, totalWaterMl: 1000 })
    const next = await add('+250 ml')
    expect(next).not.toBe(lost)
    expect(await add('+250 ml')).not.toBe(next)
  })

  it('quick-adds hydration and emits refresh after success', async () => {
    fetchMock.mockResolvedValue({
      success: true,
      totalWaterMl: 3065
    })

    const wrapper = mount(DashboardHydrationQuickCard, {
      props: {
        settings: {},
        date: '2026-03-31',
        nutrition: {
          waterMl: 2565,
          fuelingPlan: {
            dailyTotals: {
              fluid: 3000
            }
          }
        }
      },
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /></div>' },
          UBadge: { template: '<span><slot /></span>' },
          UButton: {
            props: ['disabled', 'loading'],
            template:
              '<button :disabled="disabled" :data-loading="loading" @click="$emit(\'click\')"><slot /></button>'
          },
          UIcon: { template: '<i />' },
          USkeleton: { template: '<div />' }
        }
      }
    })

    const quickAddButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('+250 ml'))
    await quickAddButton!.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(fetchMock).toHaveBeenCalledWith('/api/nutrition/hydration-quick-add', {
      method: 'POST',
      body: {
        id: expect.any(String),
        date: '2026-03-31',
        volumeMl: 250
      }
    })
    expect(wrapper.text()).toContain('3.1 L')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
  })

  it('adds to the new day when the page stayed open past midnight', async () => {
    fetchMock.mockResolvedValue({ success: true, totalWaterMl: 250 })
    const wrapper = mount(DashboardHydrationQuickCard, {
      props: { settings: {}, date: '2026-03-31', nutrition: { waterMl: 2565 } },
      global: {
        stubs: {
          UCard: { template: '<div><slot /></div>' },
          USkeleton: true,
          UBadge: true,
          UIcon: true,
          UButton: { template: '<button @click="$emit(\'click\')"><slot /></button>' }
        }
      }
    })

    today.date = '2026-04-01'
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('+250 ml'))!
      .trigger('click')
    await flushPromises()

    expect(fetchMock.mock.calls[0]![1].body.date).toBe('2026-04-01')
  })

  it('restores the previous value when quick-add fails', async () => {
    fetchMock.mockRejectedValue(new Error('network'))

    const wrapper = mount(DashboardHydrationQuickCard, {
      props: {
        settings: {},
        date: '2026-03-31',
        nutrition: {
          waterMl: 2565,
          fuelingPlan: {
            dailyTotals: {
              fluid: 3000
            }
          }
        }
      },
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /></div>' },
          UBadge: { template: '<span><slot /></span>' },
          UButton: {
            props: ['disabled', 'loading'],
            template:
              '<button :disabled="disabled" :data-loading="loading" @click="$emit(\'click\')"><slot /></button>'
          },
          UIcon: { template: '<i />' },
          USkeleton: { template: '<div />' }
        }
      }
    })

    const quickAddButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('+500 ml'))
    await quickAddButton!.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('2.6 L')
  })

  it('keeps a late water total on the day it was logged', async () => {
    const yesterday = Promise.withResolvers<{ totalWaterMl: number }>()
    fetchMock.mockReturnValueOnce(yesterday.promise).mockResolvedValueOnce({ totalWaterMl: 250 })
    const wrapper = mount(DashboardHydrationQuickCard, {
      props: {
        embedded: true,
        showHeader: false,
        settings: {},
        date: '2026-03-31',
        nutrition: { waterMl: 1500 }
      },
      global: { stubs: { UButton: { template: '<button><slot /></button>' } } }
    })
    await wrapper.get('button').trigger('click')
    await wrapper.setProps({ date: '2026-04-01', nutrition: { waterMl: 0 } })
    await wrapper.get('button').trigger('click')
    await flushPromises()
    yesterday.resolve({ totalWaterMl: 1750 })
    await flushPromises()

    expect(fetchMock).toHaveBeenLastCalledWith('/api/nutrition/hydration-quick-add', {
      method: 'POST',
      body: { id: expect.any(String), date: '2026-04-01', volumeMl: 250 }
    })
    expect(wrapper.text()).toContain('0.3 L')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
    wrapper.unmount()
  })
})
