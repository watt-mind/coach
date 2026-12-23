import { describe, expect, it, vi } from 'vitest'
import { createDashboardSaveQueue } from '../../../../app/utils/dashboard-save-queue'

const draft = (id: string, widgets: string[]) => ({
  id,
  name: id,
  layout: widgets.map((instanceId) => ({ instanceId })),
  scope: { target: 'self' },
  dateRange: null
})

function setup() {
  const save = vi.fn(async (_draft: any): Promise<void> => {})
  const refresh = vi.fn(async (): Promise<void> => {})
  const onError = vi.fn()
  return { save, refresh, onError, queue: createDashboardSaveQueue({ save, refresh, onError }) }
}

describe('createDashboardSaveQueue', () => {
  it('saves edits made to two dashboards before the first save', async () => {
    const { queue, save, refresh } = setup()
    queue.add(draft('a', ['1']))
    queue.add(draft('b', ['2']))
    await queue.flush()

    expect(save.mock.calls.map(([saved]) => saved.id)).toEqual(['a', 'b'])
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(queue.get('a')).toBeUndefined()
  })

  it.each(['save', 'refresh'] as const)(
    'keeps and saves an edit made during a %s',
    async (step) => {
      const { queue, ...mocks } = setup()
      const later = draft('a', ['1', '2'])
      mocks[step].mockImplementationOnce(async () => {
        queue.add(later)
        void queue.flush()
      })
      queue.add(draft('a', ['1']))
      await queue.flush()

      expect(mocks.save).toHaveBeenCalledTimes(2)
      expect(mocks.save).toHaveBeenLastCalledWith(later)
      expect(queue.get('a')).toBeUndefined()
    }
  )

  it('keeps a failed edit without retrying it in a loop', async () => {
    const { queue, save, refresh, onError } = setup()
    const failed = draft('a', ['1'])
    save.mockRejectedValueOnce(new Error('offline'))
    queue.add(failed)
    await queue.flush()

    expect(save).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(refresh).not.toHaveBeenCalled()
    expect(queue.get('a')).toBe(failed)

    await queue.flush()
    expect(save).toHaveBeenCalledTimes(2)
    expect(queue.get('a')).toBeUndefined()
  })

  it('removes a draft only if it is still the latest edit', () => {
    const { queue } = setup()
    const first = draft('a', ['1'])
    const second = draft('a', ['1', '2'])
    queue.add(first)
    queue.add(second)

    queue.remove(first)
    expect(queue.get('a')).toBe(second)
    queue.remove(second)
    expect(queue.get('a')).toBeUndefined()
  })
})
