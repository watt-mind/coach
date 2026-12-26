// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import Nutrition from '../../../../app/pages/share/nutrition/[token].vue'
import Wellness from '../../../../app/pages/share/wellness/[token].vue'
import Planned from '../../../../app/pages/share/planned-workout/[token].vue'
import SharedWorkout from '../../../../app/pages/share/workouts/[token].vue'
import WorkoutShare from '../../../../app/pages/workouts/[id]/share.vue'

const calls = vi.hoisted(() => ({
  request: vi.fn(),
  link: vi.fn(),
  error: null as any,
  options: null as any
}))
mockNuxtImport('useRoute', () => () => ({ params: { id: 'ride', token: 'abc' } }))
mockNuxtImport('useRequestFetch', () => () => calls.request)
mockNuxtImport('useResourceShare', () => () => ({
  shareLink: ref(''),
  generatingShareLink: ref(false),
  generateShareLink: calls.link
}))
mockNuxtImport('useAsyncData', () => async (_key: any, load: any, options: any) => {
  calls.options = options
  const data = ref(),
    error = ref()
  try {
    data.value = await load()
  } catch (e) {
    calls.error = e
    error.value = e
  }
  return { data, error, pending: ref(false), refresh: vi.fn() }
})
beforeEach(() => {
  calls.error = null
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue({ resourceType: 'WORKOUT', data: { id: 'wrong' } })
  )
})
it.each([Nutrition, Wellness, Planned])(
  'rejects a workout token on another share page',
  async (page) => {
    await mountSuspended(page, { shallow: true })
    expect(calls.error).toMatchObject({ statusCode: 404 })
  }
)
it.each([
  ['Gym', { exercises: [{ name: 'Squat' }] }, 'strength-view'],
  ['Run', { steps: [{ duration: 600 }] }, 'workout-run-chart'],
  ['Ride', { steps: [{ duration: 600 }] }, 'workout-chart']
])('shows the structure of a shared %s in its own view', async (type, structure, view) => {
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue({
      resourceType: 'PLANNED_WORKOUT',
      data: { title: 'Shared', type, durationSec: 45, structuredWorkout: structure }
    })
  )
  const html = (await mountSuspended(Planned, { shallow: true })).html()
  const views = ['strength-view', 'workout-run-chart', 'workout-chart']
  expect(views.filter((name) => html.includes(`<${name}-stub`))).toEqual([view])
  expect(html).toContain('45s')
})
it('never shows a lower maximum than average cadence for a Garmin run', async () => {
  const data = { type: 'Run', source: 'garmin', averageCadence: 85, maxCadence: 110 }
  const workout = { id: 'w', title: 'Run', date: '2026-03-10T00:00:00Z', durationSec: 600, ...data }
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(workout))
  const { vm } = await mountSuspended(SharedWorkout, { shallow: true })
  const valueOf = (key: string) =>
    (vm as any).availableMetrics.find((metric: any) => metric.key === key).value
  expect(valueOf('avgCad')).toBe('170 spm')
  expect(valueOf('maxCad')).toBe('220 spm')
})
it('loads the signed-in workout through the request fetcher and watches its id', async () => {
  calls.request.mockResolvedValue({ id: 'ride', title: 'Morning' })
  await mountSuspended(WorkoutShare, { shallow: true })
  expect(calls.request).toHaveBeenCalledWith('/api/workouts/ride', {
    query: { includeStreams: false }
  })
  expect(calls.options.watch[0].value).toBe('ride')
  expect(calls.link).toHaveBeenCalledTimes(1)
})

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
