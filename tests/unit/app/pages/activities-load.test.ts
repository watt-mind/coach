import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The page is too large to mount here, so hold the expressions its list and table rely on.
const page = readFileSync(resolve(process.cwd(), 'app/pages/activities.vue'), 'utf8')
const calendarText = readFileSync(
  resolve(process.cwd(), 'app/composables/useCalendarActivity.ts'),
  'utf8'
)

describe('activity load in the list and table (CW-1221)', () => {
  it('uses the same completion check for both mobile week totals, including zero', () => {
    expect(page.replace(/\s+/g, ' ')).toContain(
      'summary.hasCompleted ? summary.duration : summary.targetDuration'
    )
    expect(page.replace(/\s+/g, ' ')).toContain(
      'summary.hasCompleted ? summary.tss : summary.targetTss'
    )
  })
  it('counts the same load as the calendar cells and week totals', () => {
    expect(calendarText).toContain('getStressScore(activity) || activity.plannedTss')
    expect(page).toContain('calendarText.loadText(activity)')
    expect(page).toContain('getStressScore(row.original) || row.original.plannedTss')
    expect(page).not.toMatch(/(activity|row\.original)\.tss \|\|/)
  })
})

describe('adding a workout from the library in the day panel (CW-1332)', () => {
  it('opens a drawer that is hidden or collapsed', () => {
    const openLibrary = page.match(/function openLibraryFromDay\(\) \{[^}]*\}/)?.[0]
    expect(openLibrary).toContain('isWorkoutDrawerVisible.value = true')
    expect(openLibrary).toContain('isWorkoutDrawerOpen.value = true')
  })
})
