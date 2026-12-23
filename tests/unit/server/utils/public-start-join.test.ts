import { describe, expect, it } from 'vitest'

import { buildCoachJoinExperience } from '../../../../server/utils/public-join'
import { buildCoachStartExperience } from '../../../../server/utils/public-start'

const section = (type: string, enabled: boolean) => ({ type, enabled, order: 0 })

const profileWith = (profileOn: boolean, startOn: boolean) => ({
  settings: { specialties: ['Gravel'], credentials: ['Level 3'] },
  testimonials: [{ quote: 'Great' }],
  sections: ['specialties', 'credentials', 'testimonials'].map((type) => section(type, profileOn)),
  startPage: {
    sections: ['intro', 'expectations', 'proof', 'faq'].map((type) => section(type, startOn)),
    introBody: 'Intro',
    steps: [{ id: 's1' }],
    faq: [{ id: 'q1' }],
    trustNote: 'Trust'
  }
})

const user = { id: 'coach-1', name: 'Coach' }
const empty = { specialties: [], credentials: [], testimonial: null }
const full = { specialties: ['Gravel'], credentials: ['Level 3'], testimonial: { quote: 'Great' } }

const join = (profile: any) =>
  buildCoachJoinExperience({ user, profile, activeInviteAvailable: false })
const start = (profile: any) => buildCoachStartExperience({ user, profile })

describe('public start and join payloads (CW-1144)', () => {
  it('leaves out proof from hidden profile sections', () => {
    expect(join(profileWith(false, true)).proof).toEqual(empty)
    expect(start(profileWith(false, true)).proof).toEqual(empty)
  })

  it('leaves out content of hidden start page sections', () => {
    const payload = start(profileWith(true, false))
    expect(payload.proof).toEqual(empty)
    expect(payload.startPage).toMatchObject({
      sections: [],
      introBody: null,
      steps: [],
      faq: [],
      trustNote: null
    })
  })

  it('keeps everything that is switched on', () => {
    const profile = profileWith(true, true)
    expect(join(profile).proof).toEqual(full)
    expect(start(profile).proof).toEqual(full)
    expect(start(profile).startPage).toMatchObject({
      introBody: 'Intro',
      steps: [{ id: 's1' }],
      faq: [{ id: 'q1' }],
      trustNote: 'Trust'
    })
  })

  it('shows proof for the combined credibility section', () => {
    const profile = { ...profileWith(false, true), sections: [section('credibility', true)] }
    expect(join(profile).proof).toEqual(full)
  })
})
