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
  it('shows both mobile week totals against the plan, not the plan as done (CW-1455)', () => {
    const text = page.replace(/\s+/g, ' ')
    expect(text).toContain(
      'weekTotalText( summary.duration, summary.targetDuration, isWeekAhead(summary, isPastWeek(week)),'
    )
    expect(text).toContain(
      'weekTotalText( summary.tss, summary.targetTss, isWeekAhead(summary, isPastWeek(week)),'
    )
  })
  it('counts the same load as the calendar cells and week totals', () => {
    expect(calendarText).toContain('getStressScore(activity) || activity.plannedTss')
    expect(page).toContain('calendarText.loadText(activity)')
    expect(page).toContain('getStressScore(row.original) || row.original.plannedTss')
    // An entered 0 is a load, not a missing one
    expect(page).toContain('row.original.tss === 0')
    expect(page).not.toMatch(/(activity|row\.original)\.tss \|\|/)
    expect(page).toContain(`v-if="getStressScoreUnit(row.original) === 'TRIMP'">TRIMP`)
  })
})

describe('adding a workout from the library in the day panel (CW-1332)', () => {
  it('opens a drawer that is hidden or collapsed', () => {
    const openLibrary = page.match(/function openLibraryFromDay\(\) \{[^}]*\}/)?.[0]
    expect(openLibrary).toContain('isWorkoutDrawerVisible.value = true')
    expect(openLibrary).toContain('isWorkoutDrawerOpen.value = true')
  })
})

it('keeps the open week subscribed as recordings arrive', () => {
  expect(page).toMatch(
    /const selectedWeekStreams = computed\([\s\S]*?selectedWeekData.value\?\.workoutIds[\s\S]*?streamsMap.value\[id\]/
  )
  expect(page).toContain(':streams-loading="streamsLoading"')
  expect(page).not.toContain('selectedWeekStreams.value =')
})

it('includes nutrition when the panel or either nutrition display needs it', () => {
  expect(page).toMatch(
    /const includeNutrition = computed\([\s\S]*?showNutrition[\s\S]*?showFuelState[\s\S]*?nutritionMonth.value/
  )
  expect(page).toContain('includeNutrition: includeNutrition.value')
  expect(page).toMatch(
    /watch\(\s*showDayPanel,[\s\S]*?nutritionMonth.value = calendarRange.value.startDate/
  )
})
