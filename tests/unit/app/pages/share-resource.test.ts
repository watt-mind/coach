// @vitest-environment nuxt
import { athleteWeek } from '../../fixtures/athlete-week'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import Profile from '../../../../app/pages/share/profile/[token].vue'
import PublicRichText from '../../../../app/components/public/PublicRichText.vue'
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
it('shows the parts of a shared nutrition analysis instead of its Markdown', async () => {
  const data = {
    date: '2026-03-10T00:00:00Z',
    aiAnalysis: '# Analysis\n\n## Executive Summary\nGut',
    aiAnalysisJson: {
      executive_summary: 'Gut',
      sections: [{ title: 'Makros', analysis_points: ['Genug Protein'] }],
      recommendations: [{ title: 'Mehr trinken', description: 'Zwei Liter am Tag' }],
      strengths: ['Viel Gemüse']
    }
  }
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ resourceType: 'NUTRITION', data }))
  const text = (await mountSuspended(Nutrition, { shallow: true })).text()
  expect(text).toContain('Makros')
  expect(text).toContain('Genug Protein')
  expect(text).toContain('Zwei Liter am Tag')
  expect(text).toContain('Viel Gemüse')
  expect(text).not.toContain('##')
})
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
it('shows manual zero TSS when sharing the workout', async () => {
  const ride = athleteWeek.ride
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ ...ride, date: ride.date.toISOString() }))
  const { vm } = await mountSuspended(SharedWorkout, { shallow: true })
  expect((vm as any).keyStats).toContainEqual(expect.objectContaining({ key: 'load', value: '0' }))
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

it('renders report markdown with the safe public renderer even without profile JSON', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue({
      resourceType: 'REPORT',
      data: { createdAt: '2026-03-12', markdown: '## Recovery\n\n**Easy** <em>today</em>' }
    })
  )
  const wrapper = await mountSuspended(Profile, {
    shallow: true,
    global: { stubs: { PublicRichText: false } }
  })
  expect(wrapper.html()).toContain('title="default_title"')
  expect(wrapper.html()).not.toContain('profile_owner')
  const report = wrapper.getComponent(PublicRichText)
  expect(report.get('h2').text()).toBe('Recovery')
  expect(report.get('strong').text()).toBe('Easy')
  expect(report.find('em').exists()).toBe(false)
})

it('recognizes an athlete profile carried by a report link', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue({
      resourceType: 'REPORT',
      data: {
        type: 'ATHLETE_PROFILE',
        createdAt: '2026-03-12',
        analysisJson: { executive_summary: 'Ready' },
        markdown: 'fallback'
      }
    })
  )
  const wrapper = await mountSuspended(Profile, { shallow: true })
  expect(wrapper.html()).toContain('title="profile_title"')
  expect(wrapper.html()).toContain('profile_owner')
  expect(wrapper.text()).toContain('Ready')
})

it('shows a shared report with sections as on the report page', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue({
      resourceType: 'REPORT',
      user: { distanceUnits: 'Miles' },
      data: {
        type: 'CUSTOM',
        createdAt: '2026-11-01T00:00:00Z',
        analysisJson: { executive_summary: 'Solid', sections: [{ title: 'Load' }] }
      }
    })
  )
  const wrapper = await mountSuspended(Profile, { shallow: true })
  expect(wrapper.text()).toContain('Solid')
  expect(wrapper.html()).toContain('report-body-stub')
  expect(wrapper.html()).toContain('Miles')
})
