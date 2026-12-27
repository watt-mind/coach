// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Slideover from '../../../../app/components/recovery/RecoveryContextSlideover.vue'
import { isRunForOtherWellness } from '../../../../app/utils/wellness'
import { withEventDays } from '../../../../app/utils/wellness-events'

const athlete = vi.hoisted(() => ({ timezone: 'America/Los_Angeles' }))
mockNuxtImport('useAuth', () => () => ({
  data: ref({ user: { timezone: athlete.timezone } }),
  status: ref('authenticated')
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const open = async (props: Record<string, unknown>) => {
  const fetchMock = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetchMock)
  const wrapper = await mountSuspended(Slideover, { shallow: true, props: props as any })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  const save = async () => {
    await vm.handleSave()
    return fetchMock.mock.lastCall![1].body.timestamp
  }
  return { vm, save, fetchMock }
}

describe('the time of a recovery event', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Noon on 10 May in Los Angeles
    vi.setSystemTime(new Date('2026-05-10T19:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([
    ['injury', 'WELLNESS_CHECK'],
    ['soreness', 'SYMPTOM']
  ])('saves the explicit %s choice without relying on severity or text', async (id, eventType) => {
    const { vm, save, fetchMock } = await open({ open: false, createMode: true })
    const choice = vm.journeyEventOptions.find((option: { id: string }) => option.id === id)
    expect(choice).toBeDefined()
    vm.selectJourneyOption(choice)
    await save()
    expect(fetchMock.mock.lastCall![1].body).toMatchObject({ category: 'MUSCLE_PAIN', eventType })
  })

  it.each([
    ['earlier-today', '2026-05-10T15:00:00.000Z'],
    ['yesterday', '2026-05-09T16:00:00.000Z']
  ])('is on the athlete’s day for %s', async (preset, instant) => {
    athlete.timezone = 'America/Los_Angeles'
    const { vm, save } = await open({ open: false, createMode: true })
    vm.applyTimePreset(preset)
    expect(await save()).toBe(instant)
  })

  it('takes a time before now for earlier today, early in the morning', async () => {
    athlete.timezone = 'America/Los_Angeles'
    // 06:00 in Los Angeles
    vi.setSystemTime(new Date('2026-05-10T13:00:00Z'))
    const { vm, save } = await open({ open: false, createMode: true })
    vm.applyTimePreset('earlier-today')
    expect(await save()).toBe('2026-05-10T10:00:00.000Z')
  })

  it('is the current moment for now, also when the clock shows it a second time', async () => {
    athlete.timezone = 'Europe/Berlin'
    const { vm, save } = await open({ open: false, createMode: true })
    for (const now of ['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z']) {
      vi.setSystemTime(new Date(now))
      vm.applyTimePreset('earlier-today')
      vm.applyTimePreset('now')
      expect(await save()).toBe(now)
    }
  })

  // 02:30 happens twice on this night in Berlin
  it.each(['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'])(
    'does not move from %s when the time is left as it was',
    async (startAt) => {
      athlete.timezone = 'Europe/Berlin'
      const item = {
        kind: 'journey_event',
        sourceRecordId: 'e1',
        startAt
      }
      const { vm, save } = await open({ open: false, item })
      vm.journeyForm.severity = 9
      expect(await save()).toBe(item.startAt)
    }
  )
})

describe('recovery events in charts', () => {
  it('puts a journey event on the athlete’s day and leaves calendar days alone', () => {
    const at = '2026-05-09T15:30:00.000Z'
    const events = ['journey_event', 'wellness'].map(
      (kind) => ({ kind, startAt: at, endAt: at }) as any
    )
    const days = withEventDays(events, () => '2026-05-10').map((e) => e.startAt)
    expect(days).toEqual(['2026-05-10', at])
  })

  it('tells runs of other wellness records apart', () => {
    expect(isRunForOtherWellness({ tags: ['user:u', 'wellness:a'] }, 'b')).toBe(true)
    expect(isRunForOtherWellness({ tags: ['user:u', 'wellness:a'] }, 'a')).toBe(false)
    expect(isRunForOtherWellness({ tags: ['user:u'] }, 'a')).toBe(false)
  })
})

describe('the date of an imported recovery entry', () => {
  it('is the calendar day it is stored as, west of UTC too', async () => {
    athlete.timezone = 'Pacific/Honolulu'
    const item = {
      kind: 'wellness',
      sourceType: 'imported',
      origin: 'Imported',
      startAt: '2026-05-11T00:00:00.000Z'
    }
    const { vm } = await open({ open: false, item })
    expect(vm.subtitle).toBe('Imported • May 11, 2026')
  })
})
