// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import RaceCourseSection from '../../../../../app/components/events/RaceCourseSection.vue'
import { describeCourse } from '../../../../../shared/race-course'

vi.mock('@tolgee/vue', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@tolgee/vue')>()),
    useTolgee: () => ref({ getLanguage: () => 'en' }),
    useTranslate: () => ({
      t: ref((key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key))
    })
  }
})
afterEach(() => vi.unstubAllGlobals())

const gpx = (height: string) =>
  `<gpx>${Array.from({ length: 30 }, (_, i) => `<trkpt lat="${47 + i / 1000}" lon="19">${height}</trkpt>`).join('')}</gpx>`

async function choose(wrapper: Awaited<ReturnType<typeof mountSuspended>>, text: string) {
  const input = wrapper.find('input[type="file"]')
  const files = [new File([text], 'race.gpx')]
  Object.defineProperty(input.element, 'files', { value: files, configurable: true })
  await input.trigger('change')
  await vi.waitFor(async () => {
    await flushPromises()
    if (!wrapper.emitted('changed') && !wrapper.find('[role="alert"]').exists()) throw new Error()
  })
}

const props = { eventId: 'e1', leg: 'run' as const, course: null }

it('saves the profile of a chosen file and not the file', async () => {
  const fetch = vi.fn().mockResolvedValue({ success: true })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(RaceCourseSection, { props })
  await choose(wrapper, gpx('<ele>120</ele>'))
  expect(wrapper.emitted('changed')).toHaveLength(1)
  const [url, { method, body }] = fetch.mock.calls[0]!
  expect([url, method]).toEqual(['/api/events/e1/course', 'PUT'])
  expect(Object.keys(body).sort()).toEqual(['distanceM', 'elevations', 'name'])
  expect(body.elevations.every((height: number) => height === 120)).toBe(true)
})

it('says why a file is no use, or that saving failed', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(new Error('offline')))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const wrapper = await mountSuspended(RaceCourseSection, { props })
  await choose(wrapper, gpx(''))
  expect(wrapper.find('[role="alert"]').text()).toBe('race_course_error_no_elevation')
  await choose(wrapper, gpx('<ele>120</ele>'))
  await vi.waitFor(() =>
    expect(wrapper.find('[role="alert"]').text()).toBe('race_course_error_save')
  )
  expect(wrapper.emitted('changed')).toBeUndefined()
})

it('lists the parts of the course, with targets only when there is a time', async () => {
  const elevations = Array.from({ length: 101 }, (_, i) => 100 + Math.max(0, i - 50) * 6)
  const profile = { name: null, distanceM: 10000, elevations }
  const course = describeCourse(profile, { leg: 'run', seconds: 3600 })
  const wrapper = await mountSuspended(RaceCourseSection, { props: { ...props, course } })
  expect(wrapper.findAll('tbody tr')).toHaveLength(2)
  expect(wrapper.text()).toContain('/km')
  expect(wrapper.text()).toContain('1:00:00')
  await wrapper.setProps({ course: describeCourse(profile, { leg: 'run' }) })
  expect(wrapper.text()).toContain('race_course_needs_duration')
  expect(wrapper.text()).not.toContain('/km')
})
