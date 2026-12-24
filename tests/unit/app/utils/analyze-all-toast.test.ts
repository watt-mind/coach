import { describe, expect, it } from 'vitest'
import { analyzeAllIdleToast } from '../../../../app/utils/analyze-all-toast'

describe('bulk analysis that started nothing (CW-1224)', () => {
  it.each([
    [{ failed: 2, quotaRemaining: 5 }, 'analyzing_failed_title', 'error'],
    [{ failed: 0, quotaRemaining: 0 }, 'analyze_all_quota_reached', 'info'],
    [{}, 'analyze_all_nothing_new', 'info'],
    [{ failed: 0, quotaRemaining: null }, 'analyze_all_nothing_new', 'info']
  ])('explains %j', (response, key, color) => {
    expect(analyzeAllIdleToast(response)).toMatchObject({ key, color })
  })
})
