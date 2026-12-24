import { expect, it } from 'vitest'
import { analysisTextHtml, plainAnalysisText } from '../../../../app/utils/analysis-text'

it('removes the bold markers and highlights measurements', () => {
  expect(plainAnalysisText('You held **257 W**.')).toBe('You held 257 W.')
  expect(analysisTextHtml('You held **257 W**, 3.4% less.')).toBe(
    'You held <span class="font-semibold tabular-nums text-highlighted">257 W</span>, ' +
      '<span class="font-semibold tabular-nums text-highlighted">3.4%</span> less.'
  )
})

it('escapes markup in the text', () => {
  expect(analysisTextHtml('<img src=x onerror="alert(1)">')).toBe(
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
  )
})
