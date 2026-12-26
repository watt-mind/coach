import { afterEach, expect, it, vi } from 'vitest'
import emailCommand from '../../../cli/email/index'
import { dispatchTask } from '../../../server/utils/task-dispatcher'

vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: async () => ({
        id: 'athlete',
        timezone: 'Europe/Berlin',
        email: 'alex@example.test'
      })
    }
  }
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('queues the daily coach example for the current day in the athlete’s timezone', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T23:10:00Z') })
  vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
  await emailCommand.parseAsync(['queue-daily-coach', 'athlete'], { from: 'user' })
  expect(dispatchTask).toHaveBeenCalledWith(
    'send-email',
    expect.objectContaining({
      userId: 'athlete',
      templateKey: 'DailyRecommendation',
      props: expect.objectContaining({ localDay: '2026-12-26', date: 'Saturday, Dec 26' })
    }),
    { tags: ['user:athlete'] }
  )
})
