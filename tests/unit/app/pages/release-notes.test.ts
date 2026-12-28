// @vitest-environment nuxt
import { ref } from 'vue'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import ReleaseNotes from '../../../../app/pages/settings/release-notes.vue'

mockNuxtImport('useRequestFetch', () => () => async () => [])
vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'de' } })
}))

it('formats release days in the interface language even on an English server', async () => {
  const wrapper = await mountSuspended(ReleaseNotes, { shallow: true })
  expect((wrapper.vm as any).formatDate('2026-12-27')).toBe('27. Dezember 2026')
  wrapper.unmount()
})
