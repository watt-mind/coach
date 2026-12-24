import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('prose typography (CW-1140)', () => {
  it('loads the plugin that defines the prose classes', () => {
    expect(read('app/assets/css/main.css')).toMatch(/@plugin ['"]@tailwindcss\/typography['"]/)
    expect(JSON.parse(read('package.json')).devDependencies).toHaveProperty(
      '@tailwindcss/typography'
    )
  })

  // MDC output is already styled by Nuxt UI's prose components.
  it.each([
    'app/components/chat/ChatMessageContent.vue',
    'app/components/CalendarNoteModal.vue',
    'app/pages/report/[id].vue',
    'app/components/ReleaseNoteContent.vue',
    'app/pages/documentation/[...slug].vue',
    'app/pages/issues/[id].vue',
    'app/pages/admin/issues/[id].vue'
  ])('%s does not style its MDC output a second time', (file) => {
    expect(read(file)).not.toMatch(/class="[^"]*\bprose\b/)
  })
})
