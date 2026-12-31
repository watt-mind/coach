import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as vue from 'vue'
import * as runUtils from '../../../../app/utils/user-runs-client'
import * as reviewNotice from '../../../../shared/chat-review-notice'

class FakeSocket {
  static OPEN = 1
  static peers: FakeSocket[] = []
  readyState = 0
  onopen?: () => Promise<void>
  onclose?: () => void
  onmessage?: (event: { data: string }) => void
  send = vi.fn()
  close = vi.fn(() => {
    this.readyState = 3
  })
  constructor(_url: string) {
    FakeSocket.peers.push(this)
  }
  async open() {
    this.readyState = 1
    await this.onopen?.()
  }
  closed() {
    this.readyState = 3
    this.onclose?.()
  }
}

const flush = async () => {
  await vue.nextTick()
  await Promise.resolve()
  await Promise.resolve()
}

describe('useUserRuns socket ownership', () => {
  let session: vue.Ref<{ user: { id: string } } | null>
  let scope: vue.EffectScope
  let fetch: ReturnType<typeof vi.fn>
  let api: ReturnType<typeof load>
  function loadModule(name: string) {
    // Execute the production module with Nuxt's client flag and auto-imports supplied.
    // Each load has fresh singleton state; Vue scopes and watchers remain real.
    const source = readFileSync('app/composables/' + name + '.ts', 'utf8').replace(
      /import\.meta\.client/g,
      'true'
    )
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
    const exports: Record<string, any> = {}
    new Function('require', 'exports', code)(
      (id: string) =>
        id === 'vue' ? vue : id === '~~/shared/chat-review-notice' ? reviewNotice : runUtils,
      exports
    )
    return exports
  }
  function load() {
    vi.stubGlobal('useActingAsUserId', loadModule('useAthleteDay').useActingAsUserId)
    return loadModule('useUserRuns') as {
      useUserRuns: () => { isConnected: vue.Ref<boolean>; runs: vue.Ref<unknown[]> }
    }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    FakeSocket.peers = []
    session = vue.ref({ user: { id: 'A' } })
    fetch = vi.fn(async (url: string) => (url === '/api/websocket-token' ? { token: 'token' } : []))
    vi.stubGlobal('useCoachingStore', () => ({ actingAsUserId: null }))
    vi.stubGlobal('computed', vue.computed)
    vi.stubGlobal('useCookie', () => vue.ref(null))
    vi.stubGlobal('useAuth', () => ({ data: session }))
    vi.stubGlobal('$fetch', fetch)
    vi.stubGlobal('window', { location: { protocol: 'https:', host: 'example.test' } })
    vi.stubGlobal('WebSocket', FakeSocket)
    api = load()
    scope = vue.effectScope()
  })
  it('tracks the selected athlete and returns to the coach for all subscribers', async () => {
    const coaching = vue.reactive<{ actingAsUserId: string | null }>({ actingAsUserId: 'B' })
    vi.stubGlobal('useCoachingStore', () => coaching)
    fetch.mockImplementation(async () =>
      ['A', 'B'].map((id) => ({ id, tags: ['user:' + id], status: 'QUEUED' }))
    )
    const state = scope.run(() => api.useUserRuns())!
    scope.run(() => api.useUserRuns())
    await flush()
    expect(state.runs.value).toMatchObject([{ id: 'B' }])
    coaching.actingAsUserId = null
    await flush()
    await flush()
    expect(state.runs.value).toMatchObject([{ id: 'A' }])
  })
  it('gives admin impersonation precedence and switches back on exit', async () => {
    const meta = vue.ref<{ impersonatedUserId?: string }>({ impersonatedUserId: 'B' })
    const coaching = vue.reactive<{ actingAsUserId: string | null }>({ actingAsUserId: 'C' })
    vi.stubGlobal('useCoachingStore', () => coaching)
    vi.stubGlobal('useCookie', () => meta)
    fetch.mockImplementation(async () =>
      ['A', 'B'].map((id) => ({ id, tags: ['user:' + id], status: 'QUEUED' }))
    )
    const state = scope.run(() => api.useUserRuns())!
    await flush()
    expect(state.runs.value).toMatchObject([{ id: 'B' }])
    coaching.actingAsUserId = null
    meta.value = {}
    await flush()
    await flush()
    expect(state.runs.value).toMatchObject([{ id: 'A' }])
  })
  it('routes unsuccessful output to the page failure handler', async () => {
    const completed = vi.fn(),
      failed = vi.fn()
    const state = scope.run(() => (api as any).useUserRunsState({ checkOutput: true }))
    scope.run(() => {
      state.onTaskCompleted('generate-recommendations', completed)
      state.onTaskFailed('generate-recommendations', failed)
    })
    await flush()
    state.runs.value = [
      {
        id: 'one',
        taskIdentifier: 'generate-recommendations',
        status: 'COMPLETED',
        finishedAt: new Date().toISOString(),
        output: { success: false, reason: 'QUOTA_EXCEEDED' }
      }
    ]
    await flush()
    expect(completed).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledOnce()
  })
  afterEach(() => {
    scope?.stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows a live notification in the language of the reader', async () => {
    const add = vi.fn()
    vi.stubGlobal('useNotificationStore', () => ({ addNotification: () => true }))
    vi.stubGlobal('useToast', () => ({ add }))
    vi.stubGlobal('useAppNotificationText', () => (text: string) => `translated: ${text}`)
    scope.run(() => api.useUserRuns())
    await flush()
    FakeSocket.peers[0]!.onmessage?.({
      data: JSON.stringify({
        type: 'notification_new',
        notification: { title: 'Low fuel', message: 'Eat' }
      })
    })

    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'translated: Low fuel', description: 'translated: Eat' })
    )
  })

  it('shows no pop-up for the chat review notice on the chat page, which shows it itself', async () => {
    const add = vi.fn()
    vi.stubGlobal('useNotificationStore', () => ({ addNotification: () => true }))
    vi.stubGlobal('useToast', () => ({ add }))
    vi.stubGlobal('useAppNotificationText', () => (text: string) => text)
    const location = { protocol: 'http:', host: 'localhost', pathname: '/chat' }
    vi.stubGlobal('window', { location })
    scope.run(() => api.useUserRuns())
    await flush()
    const message = (link: string) =>
      FakeSocket.peers[0]!.onmessage?.({
        data: JSON.stringify({ type: 'notification_new', notification: { title: 'a', link } })
      })

    message('/privacy#quality-review')
    expect(add).not.toHaveBeenCalled()
    message('/reports')
    location.pathname = '/today'
    message('/privacy#quality-review')
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('keeps B tracked and pinging after delayed A close/open/message callbacks', async () => {
    const state = scope.run(() => api.useUserRuns())!
    await flush()
    const a = FakeSocket.peers[0]!
    await a.open()
    session.value = { user: { id: 'B' } }
    await flush()
    const b = FakeSocket.peers[1]!
    await b.open()
    a.closed()
    await a.onopen?.()
    a.onmessage?.({
      data: JSON.stringify({ type: 'run_update', runId: 'stale', status: 'EXECUTING' })
    })
    expect(state.isConnected.value).toBe(true)
    expect(state.runs.value).toEqual([])
    await vi.advanceTimersByTimeAsync(30000)
    expect(b.send).toHaveBeenCalledWith('ping')
    expect(FakeSocket.peers).toHaveLength(2)
    scope.stop()
    expect(a.close).toHaveBeenCalledTimes(1)
    expect(b.close).toHaveBeenCalledTimes(1)
    b.closed()
    await vi.advanceTimersByTimeAsync(30000)
    expect(vi.getTimerCount()).toBe(0)
    expect(FakeSocket.peers).toHaveLength(2)
  })

  it('reconnects normally but cancels a pending retry on final disposal', async () => {
    scope.run(() => api.useUserRuns())
    await flush()
    const a = FakeSocket.peers[0]!
    await a.open()
    a.closed()
    await vi.advanceTimersByTimeAsync(3000)
    expect(FakeSocket.peers).toHaveLength(2)
    const b = FakeSocket.peers[1]!
    await b.open()
    b.closed()
    scope.stop()
    await vi.advanceTimersByTimeAsync(30000)
    expect(FakeSocket.peers).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels the old retry when identity changes and closes the replacement on logout', async () => {
    scope.run(() => api.useUserRuns())
    await flush()
    FakeSocket.peers[0]!.closed()
    session.value = { user: { id: 'B' } }
    await flush()
    expect(FakeSocket.peers).toHaveLength(2)
    session.value = null
    await flush()
    FakeSocket.peers[1]!.closed()
    await vi.advanceTimersByTimeAsync(30000)
    expect(FakeSocket.peers).toHaveLength(2)
    expect(FakeSocket.peers[1]!.close).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not authenticate B with a delayed token requested by A', async () => {
    let resolve!: (value: { token: string }) => void
    fetch.mockImplementation((url: string) =>
      url === '/api/websocket-token'
        ? new Promise((done) => {
            resolve = done
          })
        : Promise.resolve([])
    )
    scope.run(() => api.useUserRuns())
    await flush()
    const a = FakeSocket.peers[0]!
    const opening = a.open()
    session.value = { user: { id: 'B' } }
    await flush()
    resolve({ token: 'old-token' })
    await opening
    expect(a.send).not.toHaveBeenCalled()
    expect(FakeSocket.peers[1]!.send).not.toHaveBeenCalled()
  })

  it('does not reopen after disposal while initialization is awaiting fetch', async () => {
    let resolve!: (value: never[]) => void
    fetch.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    scope.run(() => api.useUserRuns())
    scope.stop()
    resolve([])
    await flush()
    expect(FakeSocket.peers).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  const activeCalls = () => fetch.mock.calls.filter(([url]) => url === '/api/runs/active').length
  const receive = (socket: FakeSocket, message: object) =>
    socket.onmessage?.({ data: JSON.stringify(message) })

  it('asks once more after the socket is accepted, then only while a run is active', async () => {
    scope.run(() => api.useUserRuns())
    await flush()
    const socket = FakeSocket.peers[0]!
    await socket.open()
    receive(socket, { type: 'authenticated', userId: 'A' })
    await flush()
    expect(activeCalls()).toBe(2)

    await vi.advanceTimersByTimeAsync(120_000)
    expect(activeCalls()).toBe(2)

    receive(socket, { type: 'run_update', runId: 'run', status: 'EXECUTING' })
    await vi.advanceTimersByTimeAsync(62_000)
    expect(activeCalls()).toBeGreaterThanOrEqual(3)
    expect(activeCalls()).toBeLessThanOrEqual(5)
  })

  it.each([
    ['its result', 'EXECUTING', { status: 'COMPLETED', output: { ok: 1 } }, 'COMPLETED'],
    ['a started run whose result was cleared', 'EXECUTING', null, 'COMPLETED'],
    ['a run that ended and was cleared while the tab slept', 'QUEUED', null, 'COMPLETED'],
    ['a postponed run that ran and was cleared', 'DELAYED', null, 'COMPLETED'],
    ['a run that was cancelled', 'QUEUED', { status: 'CANCELED' }, 'CANCELED']
  ])(
    'learns how a run ended that the list no longer names: %s',
    async (_c, was, answer, status) => {
      fetch.mockImplementation(async (url: string) => {
        if (url === '/api/websocket-token') return { token: 'token' }
        if (url === '/api/runs/active') return []
        if (!answer) throw Object.assign(new Error('gone'), { statusCode: 404 })
        return { ...answer, finishedAt: new Date(Date.now() - 20 * 60_000).toISOString() }
      })
      const state = scope.run(() => api.useUserRuns())! as any
      await flush()
      await FakeSocket.peers[0]!.open()
      receive(FakeSocket.peers[0]!, {
        type: 'run_update',
        runId: 'redis:1',
        taskIdentifier: 'ingest-all',
        status: was
      })
      await state.refresh()
      expect(state.runs.value).toEqual([
        expect.objectContaining({ id: 'redis:1', taskIdentifier: 'ingest-all', status })
      ])
      // Only the run that was cleared has an outcome that nobody knows
      expect(Boolean(state.runs.value[0].resultUnknown)).toBe(!answer)
    }
  )

  it('does not show a postponed run as cancelled when a newer one took its place', async () => {
    const newer = {
      id: 'redis:2',
      taskIdentifier: 'deduplicate-workouts',
      status: 'DELAYED',
      startedAt: new Date().toISOString()
    }
    let active: object[] = []
    fetch.mockImplementation(async (url: string) => {
      if (url === '/api/websocket-token') return { token: 'token' }
      if (url === '/api/runs/active') return active
      throw Object.assign(new Error('gone'), { statusCode: 404 })
    })
    const state = scope.run(() => api.useUserRuns())! as any
    await flush()
    await FakeSocket.peers[0]!.open()
    receive(FakeSocket.peers[0]!, { type: 'run_update', ...newer, runId: 'redis:1' })
    active = [newer]
    await state.refresh()
    expect(state.runs.value.map((run: any) => run.id)).toEqual(['redis:2'])
  })

  it('keeps asking when the server never accepts the socket', async () => {
    fetch.mockImplementation(async (url: string) => {
      if (url === '/api/websocket-token') throw new Error('unavailable')
      return []
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    scope.run(() => api.useUserRuns())
    await flush()
    await FakeSocket.peers[0]!.open()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(activeCalls()).toBeGreaterThanOrEqual(4)
  })

  it('pauses while the tab is hidden and asks at once when it is shown', async () => {
    let hidden = false
    const listeners = new Map<string, Set<() => void>>()
    vi.stubGlobal('document', {
      get hidden() {
        return hidden
      },
      addEventListener: (event: string, fn: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event)!.add(fn)
      },
      removeEventListener: (event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn)
      }
    })

    scope.run(() => api.useUserRuns())
    await flush()
    const socket = FakeSocket.peers[0]!
    await socket.open()

    // Disconnect and stay disconnected while hidden -> no polling
    hidden = true
    socket.closed()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(fetch.mock.calls.filter(([url]) => url === '/api/runs/active')).toHaveLength(1)

    // Tab becomes visible while disconnected -> triggers immediate refresh & resumes polling
    hidden = false
    listeners.get('visibilitychange')?.forEach((fn) => fn())
    await flush()
    expect(fetch.mock.calls.filter(([url]) => url === '/api/runs/active')).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(16_000)
    expect(
      fetch.mock.calls.filter(([url]) => url === '/api/runs/active').length
    ).toBeGreaterThanOrEqual(3)

    scope.stop()
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0)
  })

  it('registers only one session watcher across multiple callers', async () => {
    scope.run(() => {
      api.useUserRuns()
      api.useUserRuns()
      api.useUserRuns()
    })
    await flush()
    expect(fetch.mock.calls.filter(([url]) => url === '/api/runs/active')).toHaveLength(1)

    session.value = { user: { id: 'B' } }
    await flush()
    expect(fetch.mock.calls.filter(([url]) => url === '/api/runs/active')).toHaveLength(2)
  })

  it('reloads once per lost connection, after the server has accepted the new one', async () => {
    const reload = vi.fn()
    const refresh = vi.fn()
    vi.stubGlobal('useNotificationStore', () => ({ reload }))
    scope.run(() => (api as any).useRealtimeEvents().onReconnect(refresh))
    await flush()
    await FakeSocket.peers[0]!.open()
    receive(FakeSocket.peers[0]!, { type: 'authenticated', userId: 'A' })
    expect(refresh).not.toHaveBeenCalled()

    FakeSocket.peers[0]!.closed()
    await vi.advanceTimersByTimeAsync(3000)
    await FakeSocket.peers[1]!.open()
    expect(refresh).not.toHaveBeenCalled()
    receive(FakeSocket.peers[1]!, { type: 'authenticated', userId: 'A' })
    receive(FakeSocket.peers[1]!, { type: 'authenticated', userId: 'A' })
    expect(refresh).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('marks the notification of an opened toast as read and follows other devices', async () => {
    const add = vi.fn()
    const store = { addNotification: () => true, markAsRead: vi.fn(), applyRead: vi.fn() }
    vi.stubGlobal('useNotificationStore', () => store)
    vi.stubGlobal('useToast', () => ({ add }))
    vi.stubGlobal('useAppNotificationText', () => (text: string) => text)
    vi.stubGlobal('navigateTo', vi.fn())
    scope.run(() => api.useUserRuns())
    await flush()
    const socket = FakeSocket.peers[0]!
    receive(socket, {
      type: 'notification_new',
      notification: { id: 'n1', title: 'a', message: 'b', link: '/reports' }
    })
    add.mock.calls[0]![0].onClick()
    expect(store.markAsRead).toHaveBeenCalledWith('n1')

    receive(socket, { type: 'notification_read', id: 'n1' })
    expect(store.applyRead).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }))
  })
})
