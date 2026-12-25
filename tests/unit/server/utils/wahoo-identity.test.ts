import { beforeEach, describe, expect, it, vi } from 'vitest'

import { restoreWahooIdentity } from '../../../../server/utils/wahoo-identity'

const { rows, update } = vi.hoisted(() => ({
  rows: {} as Record<string, unknown>,
  update: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findUnique: async ({ where }: any) => rows[where.userId_source_externalId.source] ?? null,
      update
    }
  }
}))

const wahooFit = { id: 'fit-row', rawJson: { id: 123, workout_type_id: 0 } }

beforeEach(() => {
  update.mockReset()
  delete rows.wahoo
  delete rows.fit_file
})

describe('restoreWahooIdentity', () => {
  it.each(['123', '123_session_2'])('gives an earlier FIT import of %s its source', async (id) => {
    rows.fit_file = wahooFit

    await restoreWahooIdentity('user-1', id)

    expect(update).toHaveBeenCalledWith({ where: { id: 'fit-row' }, data: { source: 'wahoo' } })
  })

  it('leaves an upload, and a workout that has both rows, alone', async () => {
    rows.fit_file = { id: 'upload', rawJson: { platformSessionId: '123' } }
    await restoreWahooIdentity('user-1', '123')

    rows.fit_file = wahooFit
    rows.wahoo = { id: 'wahoo-row' }
    await restoreWahooIdentity('user-1', '123')

    expect(update).not.toHaveBeenCalled()
  })
})
