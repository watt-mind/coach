import { describe, expect, it, vi } from 'vitest'
import {
  createDashboardSaveQueue,
  type DashboardRevision
} from '../../../../app/utils/dashboard-save-queue'
import { DASHBOARD_CHANGED_CODE } from '../../../../shared/dashboard-revision'

const draft = (id: string, widgets: string[]) => ({
  id,
  name: id,
  layout: widgets.map((instanceId) => ({ instanceId })),
  scope: { target: 'self' },
  dateRange: null
})

function setup() {
  const save = vi.fn(async (_draft: any): Promise<any> => {})
  const refresh = vi.fn(async (): Promise<void> => {})
  const getStored = vi.fn((_id: string): DashboardRevision | undefined => undefined)
  const onError = vi.fn()
  const onChangedElsewhere = vi.fn()
  const mocks = { save, refresh, getStored, onError, onChangedElsewhere }
  return { ...mocks, queue: createDashboardSaveQueue(mocks) }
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

  it('sends only the name, after a running save and the edits behind it', async () => {
    const { queue, save } = setup()
    let finishFirstSave = () => {}
    save.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirstSave = resolve)))
    const later = draft('a', ['1', '2'])
    queue.add(draft('a', ['1']))
    const flushed = queue.flush()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))

    queue.add(later)
    const renamed = queue.rename('a', 'New')
    await new Promise((resolve) => setTimeout(resolve))
    expect(save).toHaveBeenCalledTimes(1)

    finishFirstSave()
    await Promise.all([flushed, renamed])
    expect(save.mock.calls.slice(1)).toEqual([[later], [{ id: 'a', name: 'New' }]])
  })

  it('saves an edit made during a rename under the new name', async () => {
    const { queue, save } = setup()
    let flushed
    save.mockImplementationOnce(async () => {
      queue.add(draft('a', ['1', '2']))
      flushed = queue.flush()
    })
    await queue.rename('a', 'New')
    await flushed

    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith({ ...draft('a', ['1', '2']), name: 'New' })
  })

  it('keeps the old name on a pending edit when the rename fails', async () => {
    const { queue, save } = setup()
    queue.add(draft('a', ['1']))
    save.mockRejectedValueOnce(new Error('offline'))
    await expect(queue.rename('a', 'New')).rejects.toThrow('offline')
    await queue.flush()

    expect(save).toHaveBeenLastCalledWith(draft('a', ['1']))
  })
})

describe('a dashboard that another window changes too', () => {
  const widgets = (...ids: string[]) => ids.map((instanceId) => ({ instanceId, type: 'line' }))

  /** The server with one dashboard. `write` is a save made by somebody else. */
  function setupServer() {
    const mocks = setup()
    let stored: DashboardRevision = { updatedAt: '1', layout: widgets('a') }
    let known = stored
    const write = (layout = stored.layout) =>
      (stored = { updatedAt: String(Number(stored.updatedAt) + 1), layout })
    mocks.save.mockImplementation(async ({ layout, base }) => {
      if (layout && base && base.updatedAt !== stored.updatedAt) {
        throw { data: { data: { code: DASHBOARD_CHANGED_CODE } } }
      }
      return write(layout)
    })
    mocks.refresh.mockImplementation(async () => void (known = stored))
    mocks.getStored.mockImplementation(() => known)
    const edit = (...ids: string[]) =>
      mocks.queue.add({
        base: known,
        ...mocks.queue.get('d'),
        id: 'd',
        layout: widgets(...ids)
      })
    return { ...mocks, write, edit, stored: () => stored.layout, known: () => known.layout }
  }

  it('keeps the newer charts, says so and still saves the other parts', async () => {
    const { queue, write, edit, stored, known, save, onError, onChangedElsewhere } = setupServer()
    edit('a', 'mine')
    queue.add({ ...queue.get('d')!, dateRange: { type: 'ytd' } })
    write(widgets('a', 'theirs'))
    await queue.flush()

    expect(stored()).toEqual(widgets('a', 'theirs'))
    expect(known()).toEqual(widgets('a', 'theirs'))
    expect(save).toHaveBeenLastCalledWith({ id: 'd', dateRange: { type: 'ytd' } })
    expect(onChangedElsewhere.mock.calls).toEqual([['d', true]])
    expect(onError).not.toHaveBeenCalled()
    expect(queue.get('d')).toBeUndefined()
  })

  it('saves again when only the name or the order was changed elsewhere', async () => {
    const { queue, write, edit, stored, onChangedElsewhere } = setupServer()
    edit('a', 'mine')
    // The database returns the keys in another order
    write([{ type: 'line', instanceId: 'a' } as any])
    await queue.flush()

    expect(stored()).toEqual(widgets('a', 'mine'))
    expect(onChangedElsewhere).not.toHaveBeenCalled()
  })

  it('respects a removal in another window that restores a previously saved layout', async () => {
    const { queue, write, edit, stored, refresh, onChangedElsewhere } = setupServer()
    edit('a', 'b')
    await queue.flush()
    write(widgets('a', 'b', 'c'))
    await refresh()

    edit('a', 'b', 'c', 'd')
    write(widgets('a', 'b'))
    await queue.flush()

    expect(stored()).toEqual(widgets('a', 'b'))
    expect(onChangedElsewhere).toHaveBeenCalledWith('d', true)
  })

  it('goes on after an own save whose answer was lost', async () => {
    const { queue, write, edit, stored, save, onError, onChangedElsewhere } = setupServer()
    edit('a', 'b')
    save.mockImplementationOnce(async ({ layout }) => {
      write(layout)
      throw new Error('connection lost')
    })
    await queue.flush()
    expect(onError).toHaveBeenCalledTimes(1)

    edit('a', 'b', 'c')
    await queue.flush()
    expect(stored()).toEqual(widgets('a', 'b', 'c'))
    expect(onChangedElsewhere).not.toHaveBeenCalled()
  })

  it('does not bring back a chart that another window removed (CW-1521)', async () => {
    const { queue, write, edit, stored, refresh, onChangedElsewhere } = setupServer()
    edit('a', 'x')
    await queue.flush()
    write(widgets('a', 'x', 'y'))
    await refresh()

    // These are the charts of the first save again
    write(widgets('a', 'x'))
    edit('a', 'x', 'y', 'z')
    await queue.flush()

    expect(stored()).toEqual(widgets('a', 'x'))
    expect(onChangedElsewhere.mock.calls).toEqual([['d', true]])
  })

  it('saves an edit made while the previous one was on its way', async () => {
    const { queue, write, edit, stored, save, onChangedElsewhere } = setupServer()
    edit('a', 'b')
    save.mockImplementationOnce(async ({ layout }) => {
      edit('a', 'b', 'c')
      return write(layout)
    })
    await queue.flush()

    expect(save).toHaveBeenCalledTimes(2)
    expect(stored()).toEqual(widgets('a', 'b', 'c'))
    expect(onChangedElsewhere).not.toHaveBeenCalled()
  })

  it('shows what another window saved right after an own save', async () => {
    const { queue, write, edit, refresh, onChangedElsewhere } = setupServer()
    const load = refresh.getMockImplementation()!
    refresh.mockImplementationOnce(async () => {
      write(widgets('theirs'))
      await load()
    })
    edit('a', 'b')
    await queue.flush()

    expect(onChangedElsewhere.mock.calls).toEqual([['d', false]])
  })

  it('keeps the edit when the newer version can not be loaded', async () => {
    const { queue, write, edit, refresh, onError, onChangedElsewhere } = setupServer()
    edit('a', 'mine')
    write(widgets('theirs'))
    refresh.mockResolvedValueOnce(undefined)
    await queue.flush()

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onChangedElsewhere).not.toHaveBeenCalled()
    expect(queue.get('d')?.layout).toEqual(widgets('a', 'mine'))
  })

  it('knows which edits a closing page would lose', async () => {
    const { queue, edit, save } = setupServer()
    const small = () => true
    let answer = () => {}
    save.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve({ updatedAt: '2' })))
    )
    edit('a', 'b')
    void queue.flush()
    expect(queue.needsOpenPage(small)).toBe(false)
    expect(queue.needsOpenPage(() => false)).toBe(true)

    await vi.waitFor(() => expect(save).toHaveBeenCalled())
    expect(queue.needsOpenPage(small)).toBe(false)
    edit('a', 'b', 'c')
    expect(queue.needsOpenPage(small)).toBe(true)

    answer()
    await queue.flush()
    expect(queue.needsOpenPage(() => false)).toBe(false)
  })

  it('keeps the page open for the second of two edited dashboards', async () => {
    const { queue, save } = setup()
    save.mockImplementationOnce(() => new Promise(() => {}))
    queue.add(draft('a', ['1']))
    queue.add(draft('b', ['2']))
    void queue.flush()

    // The browser asks before the first request has started
    expect(queue.needsOpenPage(() => true)).toBe(true)
  })
})
