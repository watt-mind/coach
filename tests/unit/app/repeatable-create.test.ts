import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRepeatable } from '../../../app/utils/repeatable-create'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const failing = (send: ReturnType<typeof createRepeatable>) => {
  let sent = ''
  return send('key', async (id) => {
    sent = id
    throw new Error('offline')
  }).catch(() => sent)
}

it('repeats with the same id for some minutes after the last failure', async () => {
  const send = createRepeatable()
  const first = await failing(send)
  vi.advanceTimersByTime(4 * 60_000)
  expect(await failing(send)).toBe(first)
  vi.advanceTimersByTime(4 * 60_000)
  expect(await failing(send)).toBe(first)
  vi.advanceTimersByTime(6 * 60_000)
  expect(await failing(send)).not.toBe(first)
})

it('takes a new id once the calendar shows the saved one, also while the answer is awaited', async () => {
  const send = createRepeatable()
  const first = await failing(send)
  send.forgetShown([{ id: 'other' }])
  send.forgetShown(undefined)
  expect(await failing(send)).toBe(first)
  send.forgetShown([{ id: first }])
  const second = await failing(send)
  expect(second).not.toBe(first)

  await send('key', async (id) => {
    send.forgetShown([{ id }])
    throw new Error('offline')
  }).catch(() => {})
  expect(await failing(send)).not.toBe(second)
})
