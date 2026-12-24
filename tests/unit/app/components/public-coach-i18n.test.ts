// @vitest-environment nuxt

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import CoachJoinPage from '../../../../app/components/public/CoachJoinPage.vue'
import { UI_LOCALES } from '../../../../shared/ui-locale'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const messages = (locale: string) =>
  JSON.parse(read(`app/i18n/${locale}/public-coach.json`)) as Record<string, string>

const props = {
  coach: { name: 'Coach Jane', headline: 'Jane writes her own headline' },
  joinPage: {
    headline: 'Jane headline',
    intro: 'Jane intro',
    ctaLabel: 'Jane button',
    welcomeTitle: 'Jane welcome',
    welcomeBody: 'Jane body',
    trustTitle: 'Jane trust',
    trustNote: 'Jane note',
    unavailableMessage: 'Jane unavailable',
    steps: [{ id: 'custom', title: 'Jane step', description: 'Jane step text' }],
    faq: []
  },
  proof: { specialties: ['Jane specialty'], credentials: [], testimonial: null },
  activeInviteAvailable: true,
  signupUrl: '/join',
  loginUrl: '/login'
}

describe('public coach pages translations (CW-540)', () => {
  it('has every key in every UI locale', () => {
    const keys = Object.keys(messages('en')).sort()
    for (const locale of UI_LOCALES) {
      expect(Object.keys(messages(locale)).sort(), locale).toEqual(keys)
    }
  })

  it.each([
    'app/components/public/CoachStartPage.vue',
    'app/components/public/CoachJoinPage.vue',
    'app/pages/coach/[slug]/join.vue'
  ])('%s only uses keys that exist', (file) => {
    const keys = [...read(file).matchAll(/\bt(?:\.value)?\(\s*'([a-z_]+)'/g)].map((m) => m[1]!)

    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((key) => !(key in messages('en')))).toEqual([])
  })

  it('translates the texts the coach has not written (CW-1160)', async () => {
    const joinPage = { steps: [], faq: [] }
    const mount = (headlineName: string | null) =>
      mountSuspended(CoachJoinPage, {
        props: { ...props, coach: { ...props.coach, headlineName }, joinPage }
      })

    const text = (await mount('Jane')).text()
    expect(text).toContain('[join_default_headline]')
    expect(text).toContain('[join_default_welcome_body]')
    expect(text).toContain('[join_default_trust_note]')
    expect((await mount(null)).find('h1').text()).toBe('[join_badge]')
  })

  it('translates the page chrome and leaves the coach copy alone', async () => {
    const wrapper = await mountSuspended(CoachJoinPage, { props })
    const text = wrapper.text()

    expect(text).toContain('[join_badge]')
    expect(text).toContain('[what_happens_next]')
    expect(text).toContain('[specialties]')
    expect(text).toContain('Jane headline')
    expect(text).toContain('Jane step text')
    expect(text).toContain('Jane specialty')
    expect(text).not.toContain('What happens next')
  })
})
