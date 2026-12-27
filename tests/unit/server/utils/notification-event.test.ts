import { it, expect, vi } from 'vitest'
import { createUserNotification } from '../../../../server/utils/notifications'
const { sent, ids } = vi.hoisted(() => ({ sent: vi.fn(), ids: new Set<string>() }))
vi.mock('../../../../server/utils/ws-state', () => ({ sendToUser: sent }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    userNotification: {
      create: async ({ data }: any) => {
        if (data.id && ids.has(data.id))
          throw Object.assign(new Error('duplicate'), { code: 'P2002' })
        ids.add(data.id)
        return data
      }
    }
  }
}))
it('publishes only one message for a daily event even across languages', async () => {
  const notify = (title: string, day: string) =>
    createUserNotification('a', { title, message: 'x' }, day)
  await Promise.allSettled([notify('Ready', 'day1'), notify('Bereit', 'day1')])
  expect(sent).toHaveBeenCalledOnce()
  await notify('Ready', 'day2')
  expect(sent).toHaveBeenCalledTimes(2)
})
