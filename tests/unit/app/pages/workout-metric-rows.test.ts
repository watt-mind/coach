// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import WorkoutPage from '../../../../app/pages/workouts/[id]/index.vue'
import MetricDetailModal from '../../../../app/components/workouts/MetricDetailModal.vue'

// Every translation differs from its key and from the English wording, as in another language.
vi.mock('@tolgee/vue', async () => {
  const { ref } = await import('vue')
  return {
    useTranslate: () => ({ t: ref((key: string) => `translated:${key}`) }),
    useTolgee: () => ref({ getLanguage: () => 'de', on: () => ({ unsubscribe: () => {} }) })
  }
})

mockNuxtImport('useRoute', () => () => ({
  path: '/workouts/w1',
  fullPath: '/workouts/w1',
  params: { id: 'w1' },
  query: {},
  hash: '',
  meta: {},
  matched: []
}))

describe('workout metric rows (CW-1165)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens every row with its English identifier', async () => {
    const fetch = vi.fn(async (url: string) =>
      url === '/api/workouts/w1'
        ? {
            id: 'w1',
            title: 'Ride',
            type: 'Ride',
            date: '2026-06-01T10:00:00Z',
            durationSec: 3600,
            tss: 80,
            trainingLoad: 80,
            averageHr: 140,
            averageWatts: 200,
            normalizedPower: 220
          }
        : url.endsWith('/definitions')
          ? []
          : { points: [] }
    )
    vi.stubGlobal('$fetch', fetch)

    const wrapper = await mountSuspended(WorkoutPage, {
      global: { stubs: { ClientOnly: true, UTooltip: { template: '<div><slot /></div>' } } }
    })
    await flushPromises()
    await wrapper.get('#metrics button').trigger('click')

    // One mount for all rows, because this page takes seconds to render.
    for (const [labelKey, metricKey] of [
      ['metrics_tss', 'TSS (Load)'],
      ['metrics_avg_hr', 'Avg HR'],
      ['metrics_avg_power', 'Avg Power'],
      ['metrics_np', 'Norm Power']
    ]) {
      const row = wrapper
        .findAll('#metrics div.cursor-pointer')
        .find((element) => element.text().startsWith(`translated:${labelKey}`))!
      await row.trigger('click')
      await flushPromises()

      const modal = wrapper.findComponent(MetricDetailModal)
      expect(modal.props('metricKey')).toBe(metricKey)
      expect(modal.props('label')).toBe(`translated:${labelKey}`)
      expect(fetch).toHaveBeenCalledWith('/api/workouts/w1/metric-history', {
        query: { metricKey, limit: 12 }
      })
    }
    wrapper.unmount()
  })

  it('does not show the FIT values again for a load of 0 and cleared calories', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) =>
        url === '/api/workouts/w1'
          ? {
              id: 'w1',
              title: 'Ride',
              type: 'Ride',
              date: '2026-06-01T10:00:00Z',
              durationSec: 3600,
              tss: 0,
              calories: null,
              manuallyEditedFields: ['tss', 'calories'],
              streams: {
                extrasMeta: {
                  sessionSummary: { trainingStressScore: 87.3, totalCalories: 543 }
                }
              }
            }
          : url.endsWith('/definitions')
            ? []
            : { points: [] }
      )
    )

    const wrapper = await mountSuspended(WorkoutPage, {
      global: { stubs: { ClientOnly: true, UTooltip: { template: '<div><slot /></div>' } } }
    })
    await flushPromises()
    await wrapper.get('#metrics button').trigger('click')

    const rows = wrapper.findAll('#metrics div.cursor-pointer').map((row) => row.text())
    expect(rows.filter((row) => row.startsWith('translated:metrics_tss'))).toHaveLength(1)
    expect(rows.join()).not.toContain('87.3')
    expect(rows.join()).not.toContain('543')
    wrapper.unmount()
  })

  it('shows no load for a FIT file that recorded 0 (CW-1505)', async () => {
    const ride = {
      id: 'w1',
      title: 'Ride',
      type: 'Ride',
      date: '2026-06-01T10:00:00Z',
      durationSec: 3600,
      tss: null,
      streams: { extrasMeta: { sessionSummary: { trainingStressScore: 0, totalAscent: 0 } } }
    }
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) =>
        url === '/api/workouts/w1' ? ride : url.endsWith('/definitions') ? [] : { points: [] }
      )
    )

    const wrapper = await mountSuspended(WorkoutPage, {
      global: { stubs: { ClientOnly: true, UTooltip: { template: '<div><slot /></div>' } } }
    })
    await flushPromises()
    await wrapper.get('#metrics button').trigger('click')

    const rows = wrapper.findAll('#metrics div.cursor-pointer').map((row) => row.text())
    expect(rows.join()).toContain('translated:detail_total_ascent')
    expect(rows.join()).not.toContain('translated:metrics_tss')
    wrapper.unmount()
  })

  it('explains a load that is TRIMP as TRIMP', async () => {
    vi.stubGlobal('$fetch', async (url: string) =>
      url === '/api/workouts/w1'
        ? { id: 'w1', title: 'Run', type: 'Run', date: '2026-06-01T10:00:00Z', trimp: 80 }
        : url.endsWith('/definitions')
          ? []
          : { points: [] }
    )

    const wrapper = await mountSuspended(WorkoutPage, { shallow: true })
    await flushPromises()

    const row = (wrapper.vm as any).$.setupState.impactRows.at(-1)
    expect(row).toMatchObject({ key: 'TRIMP', help: 'translated:trimp' })
  })
})
