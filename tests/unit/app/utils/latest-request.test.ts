import { describe, expect, it } from 'vitest'
import { createLatestRequest } from '../../../../app/utils/latest-request'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function setup() {
  const state = { room: 'a', applied: [] as string[] }
  const requests = createLatestRequest(() => state.room)
  const load = async (response: Promise<string>) => {
    const isCurrent = requests.begin()
    const value = await response
    if (isCurrent()) state.applied.push(value)
  }
  return { state, load }
}

describe('createLatestRequest (CW-814)', () => {
  it('drops a late response for the previous room', async () => {
    const { state, load } = setup()
    const a = deferred<string>()
    const b = deferred<string>()

    const loadA = load(a.promise)
    state.room = 'b'
    const loadB = load(b.promise)
    b.resolve('b memories')
    await loadB
    a.resolve('a memories')
    await loadA

    expect(state.applied).toEqual(['b memories'])
  })

  it('drops a response when the room changed without a new request', async () => {
    const { state, load } = setup()
    const a = deferred<string>()

    const loadA = load(a.promise)
    state.room = 'b'
    a.resolve('a memories')
    await loadA

    expect(state.applied).toEqual([])
  })

  it('drops an older response for the same room', async () => {
    const { state, load } = setup()
    const first = deferred<string>()
    const second = deferred<string>()

    const loadFirst = load(first.promise)
    const loadSecond = load(second.promise)
    second.resolve('new')
    await loadSecond
    first.resolve('old')
    await loadFirst

    expect(state.applied).toEqual(['new'])
  })
})
