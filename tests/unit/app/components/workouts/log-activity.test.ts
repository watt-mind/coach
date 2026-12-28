// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import LogActivityModal from '../../../../../app/components/workouts/LogActivityModal.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

const sent: any[] = []
let failures = 0
vi.stubGlobal('$fetch', async (_url: string, options: any) => {
  sent.push(options.body)
  if (failures-- > 0) throw new Error('No answer')
  return { success: true }
})

async function open(date: string, defaultType?: string) {
  const wrapper = await mountSuspended(LogActivityModal, {
    props: { open: true, date, defaultType },
    global: {
      stubs: { UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' } }
    }
  })
  const type = async (selector: string, value: string) => {
    await wrapper.get(selector).setValue(value)
  }
  return { wrapper, type, submit: () => wrapper.get('form').trigger('submit') }
}

describe('logging an activity by hand', () => {
  beforeEach(() => {
    sent.length = 0
    failures = 0
  })

  it('sends the workout for its day', async () => {
    const { wrapper, type, submit } = await open('2026-01-14')
    await type('input[aria-required]', 'Lunch run')
    await type('input[placeholder="60"]', '30.5')
    await submit()
    await submit()
    await flushPromises()

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      title: 'Lunch run',
      durationSec: 1830,
      date: '2026-01-14',
      distanceMeters: null
    })
    expect(wrapper.emitted('created')).toHaveLength(1)
  })

  it('sends an entry again with the same id, and the next one with another', async () => {
    failures = 1
    const { wrapper, type, submit } = await open('2026-01-14')
    const enter = async () => {
      await type('input[aria-required]', 'Yoga')
      await type('input[placeholder="60"]', '30')
      await submit()
      await flushPromises()
    }
    await enter()
    await submit()
    await flushPromises()
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await enter()

    const [first, again, next] = sent.map(({ entryId }) => entryId)
    expect(first).toMatch(/^[\w-]{36}$/)
    expect(again).toBe(first)
    expect(next).toBeTruthy()
    expect(next).not.toBe(first)
  })

  it('says so when the entry changed since it was sent', async () => {
    failures = 3
    const { type, submit } = await open('2026-01-14')
    await type('input[aria-required]', 'Yoga')
    for (const minutes of ['30', '45', '45']) {
      await type('input[placeholder="60"]', minutes)
      await submit()
      await flushPromises()
    }

    expect(new Set(sent.map(({ entryId }) => entryId)).size).toBe(1)
    expect(sent.map(({ isCorrection }) => isCorrection)).toEqual([undefined, true, true])
  })

  it('starts with the sport of the latest workout, if it is on offer', async () => {
    for (const [latest, expected] of [
      ['Run', 'Run'],
      ['Kite Buggy', 'Ride']
    ]) {
      const { type, submit } = await open('2026-01-14', latest)
      await type('input[aria-required]', 'Morning')
      await type('input[placeholder="60"]', '30')
      await submit()
      await flushPromises()
      expect(sent.at(-1).type).toBe(expected)
    }
  })

  it.each([
    ['a negative duration', '2026-01-14', '-5'],
    ['a day to come', '2999-01-01', '60']
  ])('refuses %s', async (_name, date, minutes) => {
    const { type, submit } = await open(date)
    await type('input[aria-required]', 'Lunch run')
    await type('input[placeholder="60"]', minutes)
    await submit()
    await flushPromises()

    expect(sent).toHaveLength(0)
  })
})

it('takes today after midnight in a form opened the evening before', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-09T12:00:00Z'))
  const { wrapper, type } = await open('')
  await type('input[aria-required]', 'Yoga')
  await type('input[placeholder="60"]', '30')

  vi.setSystemTime(new Date('2026-03-10T12:00:00Z'))
  document.dispatchEvent(new Event('visibilitychange'))
  await type('input[type="date"]', '2026-03-10')

  expect(wrapper.get('input[type="date"]').attributes('max')).toBe('2026-03-10')
  expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
  expect((wrapper.get('input[aria-required]').element as HTMLInputElement).value).toBe('Yoga')
  wrapper.unmount()
  vi.useRealTimers()
})

it('reuses the manual entry id when the response was lost', async () => {
  const { type, submit } = await open('2026-01-14')
  await type('input[aria-required]', 'Ride')
  await type('input[placeholder="60"]', '30')
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  await submit()
  await flushPromises()
  await submit()
  await flushPromises()
  const ids = fetch.mock.calls.map(([, options]) => options.body.entryId)
  expect(ids[0]).toBeTruthy()
  expect(ids).toEqual([ids[0], ids[0]])
})

it('locks the form while the activity is sent', async () => {
  const pending = Promise.withResolvers<unknown>()
  vi.stubGlobal('$fetch', () => pending.promise)
  const { wrapper, type, submit } = await open('2026-01-14')
  await type('input[aria-required]', 'Ride')
  await type('input[placeholder="60"]', '30')
  await submit()

  expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
  pending.resolve({})
  await flushPromises()
  expect(wrapper.get('fieldset').attributes('disabled')).toBeUndefined()
  wrapper.unmount()
})

it('refuses a start time the clocks skip on that day', async () => {
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const user = useUserStore()
  user.profile = { timezone: 'Europe/Budapest' } as any
  const { wrapper, type, submit } = await open('2026-03-29')
  await type('input[aria-required]', 'Night run')
  await type('input[placeholder="60"]', '30')
  await type('input[type="time"]', '02:30')
  await submit()
  await flushPromises()

  expect(fetch).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('log_skipped_time')
  await type('input[type="time"]', '03:30')
  await submit()
  await flushPromises()
  expect(fetch.mock.calls[0]![1].body.date).toBe('2026-03-29T01:30:00.000Z')
  user.profile = null
  wrapper.unmount()
})

it('refuses a year of five digits', async () => {
  const { wrapper } = await open('12026-01-14')
  expect((wrapper.vm as any).isFutureDay).toBe(true)
  wrapper.unmount()
})
