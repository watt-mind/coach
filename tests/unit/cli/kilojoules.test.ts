import { expect, it, vi } from 'vitest'
import command from '../../../cli/backfill/kilojoules'
const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('../../../cli/database', () => ({
  openCliDatabase: () => ({
    close: vi.fn(),
    prisma: {
      workout: {
        update,
        findMany: async () => [
          { id: 'ultra', averageWatts: 150, durationSec: 144000, kilojoules: 21600 },
          { id: 'unknown', averageWatts: null, durationSec: 3600, kilojoules: 30000 },
          { id: 'joules', averageWatts: 200, durationSec: 3600, kilojoules: 720000 }
        ]
      }
    }
  })
}))
it('repairs only values confirmed by power and lists uncertain rows', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  await command.parseAsync([], { from: 'user' })
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ id: 'joules' }),
      data: { kilojoules: 720 }
    })
  )
  expect(log.mock.calls.flat().join(' ')).toContain('unknown')
  log.mockRestore()
})
