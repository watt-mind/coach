import { expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])

const { calls, prisma, deletePrivateAsset } = vi.hoisted(() => {
  const calls: string[] = []
  return {
    calls,
    deletePrivateAsset: vi.fn(),
    prisma: {
      chatParticipant: { findUnique: vi.fn(async () => ({ userId: 'user-1' })) },
      chatRoom: { update: vi.fn(async () => calls.push('room deleted')) },
      chatMessage: { findMany: vi.fn() }
    }
  }
})
vi.stubGlobal('prisma', prisma)
vi.mock('../../../../../server/utils/db', () => ({ prisma }))
vi.mock('../../../../../server/utils/storage', () => ({ deletePrivateAsset }))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))

const file = (name: string) => ({
  url: `https://storage.googleapis.com/private-files/chat/user-1/${name}.jpg`
})

it('deletes the files of a deleted chat, except those another chat uses', async () => {
  vi.stubEnv('GCS_PRIVATE_BUCKET_NAME', 'private-files')
  prisma.chatMessage.findMany.mockImplementation(async ({ where }: any) => {
    calls.push(where.roomId ? 'own files' : 'remaining files')
    return where.roomId
      ? [{ files: [file('gone'), file('shared')] }]
      : [{ files: [file('shared')] }]
  })
  const { default: handler } = await import('../../../../../server/api/chat/rooms/[id].delete')

  await handler({ context: { params: { id: 'room-1' } } } as any)

  expect(calls).toEqual(['room deleted', 'own files', 'remaining files'])
  expect(deletePrivateAsset.mock.calls.map(([path]) => path)).toEqual(['chat/user-1/gone.jpg'])
  vi.unstubAllEnvs()
})
