import { beforeEach, expect, it, vi } from 'vitest'
import { userMemoryService } from '../../../../../server/utils/services/userMemoryService'

const db = vi.hoisted(() => ({ memory: {} as any, beforeUpdate: () => {} }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    userMemory: {
      findFirst: async () => ({ ...db.memory }),
      update: async ({ where, data }: any) => {
        db.beforeUpdate()
        if (where.status && where.status !== db.memory.status) {
          throw Object.assign(new Error('gone'), { code: 'P2025' })
        }
        return Object.assign(db.memory, data)
      }
    }
  }
}))

beforeEach(() => {
  db.beforeUpdate = () => {}
  db.memory = { id: 'm1', userId: 'user-1', content: 'Sore knee', status: 'ACTIVE' }
})

const change = () =>
  userMemoryService.updateMemory('user-1', 'm1', { content: 'Knee is fine' }, { onlyActive: true })

it('changes an active memory', async () => {
  await expect(change()).resolves.toMatchObject({ content: 'Knee is fine' })
})

it('leaves a deleted memory alone, also one deleted just before the write', async () => {
  db.beforeUpdate = () => (db.memory.status = 'DELETED')
  await expect(change()).resolves.toBeNull()
  await expect(change()).resolves.toBeNull()
  expect(db.memory.content).toBe('Sore knee')
})
