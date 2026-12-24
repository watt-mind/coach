// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import CoachJoinPage from '../../../../app/components/public/CoachJoinPage.vue'
import { buildDefaultCoachPublicProfile } from '../../../../shared/public-presence'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => `[${key}]`) })
}))

const steps = buildDefaultCoachPublicProfile().joinPage.steps
const mount = (session: object | null, joinSteps = steps) =>
  mountSuspended(CoachJoinPage, {
    props: {
      coach: { name: 'Coach Jane' },
      joinPage: {
        headline: 'Join',
        intro: '',
        ctaLabel: 'Join this coach',
        welcomeTitle: '',
        trustTitle: '',
        trustNote: '',
        unavailableMessage: '',
        steps: joinSteps,
        faq: []
      },
      proof: { specialties: [], credentials: [] },
      activeInviteAvailable: true,
      session,
      signupUrl: '/join',
      loginUrl: '/login'
    }
  })

describe('coach invite page by visitor (CW-561)', () => {
  it('drops the account step and offers a way out when signed in', async () => {
    const text = (await mount({ user: {} })).text()

    expect(text).not.toContain('[default_coach_join_step_account_title]')
    expect(text).toContain('[default_coach_join_step_connect_title]')
    expect(text).toContain('[not_now]')
  })

  it('keeps the account step and no skip link when signed out', async () => {
    const text = (await mount(null)).text()

    expect(text).toContain('[default_coach_join_step_account_title]')
    expect(text).not.toContain('[not_now]')
  })

  it('keeps a first step the coach rewrote', async () => {
    const own = [{ ...steps[0]!, title: 'Bring your race calendar' }, ...steps.slice(1)]

    expect((await mount({ user: {} }, own)).text()).toContain('Bring your race calendar')
  })
})
