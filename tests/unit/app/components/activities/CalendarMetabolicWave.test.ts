// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import CalendarMetabolicWave from '../../../../../app/components/activities/CalendarMetabolicWave.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
mockNuxtImport('useFormat', () => () => ({ formatDateUTC: () => 'day' }))

afterEach(() => {
  vi.useRealTimers()
})

const quarterHour = 15 * 60000

function dayPoints(dateKey: string, start: string, count: number, times: (i: number) => string) {
  const from = Date.parse(start)
  return Array.from({ length: count }, (_, i) => ({
    time: times(i),
    timestamp: from + i * quarterHour,
    dateKey,
    level: 50,
    isFuture: false,
    dataType: 'current' as const
  }))
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

const xs = (d: string) => [...d.matchAll(/([\d.]+),/g)].map((match) => Number(match[1]))

const mount = (dateKey: string, points: any[]) =>
  mountSuspended(CalendarMetabolicWave, {
    props: { week: [{ date: new Date(`${dateKey}T00:00:00Z`) }], weekIndex: 0, points }
  })

it('keeps every reading of the repeated hour when daylight saving ends', async () => {
  // 1 November 2026 in Los Angeles has 25 hours, and 01:00 to 01:45 twice
  const points = dayPoints('2026-11-01', '2026-11-01T07:00:00Z', 101, (i) =>
    clock(i < 8 ? i * 15 : (i - 4) * 15)
  )
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
  const wrapper = await mount('2026-11-01', points)

  const line = xs(wrapper.findAll('path')[1]!.attributes('d')!)
  expect(line).toHaveLength(100)
  expect(line).toEqual([...new Set(line)].sort((a, b) => a - b))
})

it("splits past and projection by the instant, not by the browser's clock", async () => {
  // Midnight in Auckland, and 1 January 00:00 UTC is 13:00 there
  const points = dayPoints('2027-01-01', '2026-12-31T11:00:00Z', 97, (i) => clock(i * 15))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
  const wrapper = await mount('2027-01-01', points)

  const [, past, future] = wrapper.findAll('path').map((path) => path.attributes('d')!)
  expect(xs(past!)).toHaveLength(53)
  expect(xs(future!)).toHaveLength(43)
})
