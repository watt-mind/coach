import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  COACH_DEFAULT_TEXTS,
  coachDefaultBullet,
  coachDefaultText
} from '../../../../app/utils/coachDefaultText'
import { UI_LOCALES } from '../../../../shared/ui-locale'

const messages = (locale: string) =>
  JSON.parse(
    readFileSync(resolve(process.cwd(), `app/i18n/${locale}/public-coach.json`), 'utf8')
  ) as Record<string, string>
const t = (key: string) => `[${key}]`

describe('coach page default texts (CW-1170)', () => {
  it('keeps the English wording and has every text in every UI locale', () => {
    const en = messages('en')
    for (const [key, text] of COACH_DEFAULT_TEXTS) {
      expect(en[key], key).toBe(text)
      for (const locale of UI_LOCALES)
        expect(messages(locale)[key], `${locale} ${key}`).toBeTruthy()
    }
  })

  it('translates a default only while it is untouched and in its own place', () => {
    const id = 'coach-start-step-request'
    const title = 'Tell the coach what you need'

    expect(coachDefaultText(t, id, 'title', title)).toBe('[default_coach_start_step_request_title]')
    expect(coachDefaultText(t, id, 'title', `${title}!`)).toBe(`${title}!`)
    expect(coachDefaultText(t, id, 'description', title)).toBe(title)
    expect(coachDefaultText(t, 'custom', 'title', title)).toBe(title)
    expect(coachDefaultText(t, id, 'title', null)).toBeNull()
  })

  it('recognises a default bullet wherever it stands', () => {
    expect(coachDefaultBullet(t, 'The coach reviews your request first')).toBe(
      '[default_no_commitment_bullet_4]'
    )
    expect(coachDefaultBullet(t, 'My own bullet')).toBe('My own bullet')
  })

  it('still recognises an earlier default that a coach has saved', () => {
    expect(coachDefaultBullet(t, 'The coach reviews fit first')).toBe(
      '[default_no_commitment_bullet_4]'
    )
    expect(
      coachDefaultText(
        t,
        'coach-join-step-connect',
        'description',
        'We will connect your athlete account to this coach using their current public join link.'
      )
    ).toBe('[default_coach_join_step_connect_description]')
  })
})
