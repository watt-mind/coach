import { afterEach, expect, it, vi } from 'vitest'

const userId = 'dashboard-settings-user'
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'dashboard-settings-user' } })
}))

const { prisma } = await import('../../server/utils/db')
const patchSettings = (await import('../../server/api/user/settings.patch')).default as any

afterEach(() => prisma.user.deleteMany({ where: { id: userId } }))

it('keeps every setting of requests that arrive together', async () => {
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } })
  const keys = Array.from({ length: 8 }, (_, index) => `chart${index}`)

  await Promise.all(
    keys.map((key) =>
      patchSettings({ body: { dashboardSettings: { fitnessCharts: { [key]: 1 } } } })
    )
  )

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  expect(Object.keys((user.dashboardSettings as any).fitnessCharts).sort()).toEqual(keys)
})
