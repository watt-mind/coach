import { expect, it } from 'vitest'
import { readFitSession } from '../../../../app/utils/fit-session'

it('reads the session of a FIT file under its present and its former name', () => {
  const session = { totalElapsedTime: 4000, totalTimerTime: 3600 }
  expect(readFitSession({ sessionSummary: session })).toBe(session)
  expect(readFitSession({ fitSession: session })).toBe(session)
  expect(readFitSession({ sessionSummary: null })).toBeNull()
  expect(readFitSession(null)).toBeNull()
})
