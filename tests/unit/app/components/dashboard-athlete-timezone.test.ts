// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DailyCheckinModal from '../../../../app/components/dashboard/DailyCheckinModal.vue'
import { MIDNIGHT_SPREAD_MS } from '../../../../app/composables/useZonedDay'
import RecentActivityCard from '../../../../app/components/dashboard/RecentActivityCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { id: 'coach', timezone: 'UTC' } }) }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-07-31T12:00:00Z'))
  useCoachingStore().actingAsUserId = 'athlete'
  useUserStore().profile = { id: 'athlete', timezone: 'Pacific/Kiritimati' }
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
})

afterEach(() => {
  useCoachingStore().actingAsUserId = null
  useUserStore().profile = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('uses the athlete’s day for wellness staleness and the zone for profile timestamps', async () => {
  const wrapper = await mountSuspended(
    defineComponent({
      setup() {
        const status = useDataStatus()
        return () =>
          [
            status.checkWellnessStale('2026-07-31').label,
            status.checkWellnessStale('2026-08-01').label,
            status.checkProfileStale('2026-07-24T09:00:00Z').label
          ].join('/')
      }
    })
  )
  expect(wrapper.text()).toBe('data_status_yesterday/data_status_current/profile_status_days_old')
  wrapper.unmount()
})

it('filters recovery records by calendar day and timed events by the athlete’s midnight', async () => {
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue([
      { kind: 'wellness', id: 'reading', startAt: '2026-08-01', endAt: '2026-08-01' },
      { kind: 'journey_event', id: 'before', startAt: '2026-07-31T09:00:00Z' },
      { kind: 'journey_event', id: 'after', startAt: '2026-07-31T11:00:00Z' }
    ])
  )
  const wrapper = await mountSuspended(
    defineComponent({
      setup() {
        const { activeToday } = useRecoveryContext(ref(14))
        return () => activeToday.value.map((item) => item.id).join(',')
      }
    })
  )
  await flushPromises()
  expect(wrapper.text()).toBe('reading,after')
  wrapper.unmount()
})

it('keeps the athlete’s current check-in out of history', async () => {
  const wrapper = await mountSuspended(DailyCheckinModal, { shallow: true, props: { open: false } })
  const modal = wrapper.vm as any
  modal.checkin = { id: 'entry', date: '2026-08-01', status: 'COMPLETED', questions: [] }
  expect(modal.viewingHistory).toBe(false)
  wrapper.unmount()
})

it('labels both recorded sessions and date-only entries in the athlete’s day', async () => {
  const wrapper = await mountSuspended(RecentActivityCard, { shallow: true })
  const card = wrapper.vm as any
  expect(card.getDateLabel('2026-07-31', 'nutrition')).toBe('recent_activity_yesterday')
  expect(card.getDateLabel('2026-07-31T09:00:00Z', 'workout')).toBe('recent_activity_yesterday')
  expect(card.getDateLabel('2026-07-31T11:00:00Z', 'workout')).toBe('recent_activity_today')
  wrapper.unmount()
})

it('rolls the page and its wellness status over together at athlete midnight', async () => {
  vi.setSystemTime(new Date('2026-07-31T09:59:59Z'))
  const status = defineComponent({
    setup() {
      const { checkWellnessStale } = useDataStatus()
      return () => checkWellnessStale('2026-07-31').label
    }
  })
  const wrapper = await mountSuspended(
    defineComponent({
      setup() {
        const { dayKey } = useAthleteDay()
        return () => h('div', [dayKey.value, h(status)])
      }
    })
  )
  expect(wrapper.text()).toBe('2026-07-31data_status_current')
  await vi.advanceTimersByTimeAsync(1000 + MIDNIGHT_SPREAD_MS)
  expect(wrapper.text()).toBe('2026-08-01data_status_yesterday')
  wrapper.unmount()
})
