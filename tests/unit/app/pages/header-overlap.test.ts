import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// CW-1125: layout cannot be measured in unit tests, so hold the classes the fix relies on.
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('headers with the sidebar open (CW-1125)', () => {
  it('shows icon-only explorer actions until they fit beside the coaching links', () => {
    const page = read('app/pages/analytics/workout-explorer.vue')

    for (const key of ['back_to_analytics', 'explorer_comparison_mode', 'pin_to_dashboard']) {
      expect(page).toContain(`:aria-label="t('${key}')"`)
      expect(page).toContain(`<span class="hidden min-[1800px]:inline">{{ t('${key}') }}</span>`)
    }
  })

  it('wraps the calendar legend and lets the Library button fit its label', () => {
    const page = read('app/pages/activities.vue')
    const library = page.slice(page.indexOf('icon="i-heroicons-rectangle-stack"'))

    expect(page).toContain('class="hidden md:flex flex-wrap items-center')
    expect(library.slice(0, library.indexOf('</UButton>'))).not.toContain('size-11')
  })
})
