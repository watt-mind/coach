import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
const page = readFileSync('app/pages/fitness/index.vue', 'utf8')
it('requests only recorded FTP history', () => {
  expect(
    page.slice(page.indexOf('/api/performance/ftp-evolution'), page.indexOf('/api/goals'))
  ).toContain('includeEstimates: false')
})
