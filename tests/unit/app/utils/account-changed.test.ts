// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  reloadForChangedAccount,
  takeAccountChangedNotice
} from '../../../../app/utils/account-changed'

describe('account change with site storage blocked', () => {
  const reload = vi.fn()
  const beforeReload = vi.fn()

  beforeEach(() => {
    reload.mockReset()
    beforeReload.mockReset()
    vi.spyOn(window.location, 'reload').mockImplementation(reload)
    vi.stubGlobal(
      'sessionStorage',
      new Proxy(
        {},
        {
          get: () => () => {
            throw new DOMException('Access denied', 'SecurityError')
          }
        }
      )
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('still reloads for the new account', () => {
    vi.spyOn(performance, 'now').mockReturnValue(60_000)
    reloadForChangedAccount(beforeReload)
    expect(beforeReload).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload a page that has only just loaded', () => {
    vi.spyOn(performance, 'now').mockReturnValue(500)
    reloadForChangedAccount(beforeReload)
    expect(reload).not.toHaveBeenCalled()
  })

  it('has no notice to show', () => {
    expect(takeAccountChangedNotice()).toBe(false)
  })
})
