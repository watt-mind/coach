import { describe, expect, it } from 'vitest'
import {
  getFirstValidationMessage,
  validateCoachStartPageDraft,
  validatePublicProfileDraft
} from '../../../../app/utils/publicPresenceValidation'

const t = (key: string) => key

describe('publicPresenceValidation', () => {
  it('reports each invalid field with a translated message', () => {
    const errors = validatePublicProfileDraft(
      {
        settings: { ctaUrl: 'nope', websiteUrl: 'https://example.com' },
        sections: [
          { type: 'videoIntro', content: { videoUrl: 'https://example.com' } },
          {
            type: 'contact',
            content: {
              methods: [
                { type: 'email', value: 'x' },
                { type: 'phone', value: 'x' }
              ]
            }
          }
        ]
      },
      'coach',
      t
    )
    expect(errors).toEqual({
      'settings.ctaUrl': 'validation_url',
      'sections.0.content.videoUrl': 'validation_youtube',
      'sections.1.content.methods.0.value': 'validation_email',
      'sections.1.content.methods.1.value': 'validation_phone'
    })
    expect(getFirstValidationMessage(errors, t)).toBe('validation_url')
  })

  it('accepts a start page without links and falls back to a general message', () => {
    const errors = validateCoachStartPageDraft({ sections: [{ type: 'pricing' }] }, t)
    expect(errors).toEqual({})
    expect(getFirstValidationMessage(errors, t)).toBe('validation_review_fields')
  })

  it('accepts http, https, and mailto link URLs and skips unchanged stored invalid URLs', () => {
    const validErrors = validatePublicProfileDraft(
      {
        settings: {
          ctaUrl: 'mailto:coach@example.com',
          websiteUrl: 'http://example.com',
          socialLinks: [{ label: 'Email', url: 'mailto:hello@example.com' }]
        },
        sections: [
          {
            type: 'contact',
            content: {
              methods: [{ type: 'link', value: 'mailto:info@example.com' }]
            }
          }
        ]
      },
      'coach',
      t
    )
    expect(validErrors).toEqual({})

    const legacyErrors = validatePublicProfileDraft(
      {
        settings: {
          websiteUrl: 'ftp://legacy.example.com',
          ctaUrl: 'javascript:void(0)'
        }
      },
      'coach',
      t,
      new Set(['ftp://legacy.example.com'])
    )
    expect(legacyErrors).toEqual({
      'settings.ctaUrl': 'validation_url'
    })
  })
})
