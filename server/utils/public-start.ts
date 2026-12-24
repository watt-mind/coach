import { buildPublicCoachPath, buildPublicCoachStartPath } from '../../shared/public-presence'
import { buildCoachProof } from './public-join'

export function getCoachStartCoverImage(profile: any) {
  return (profile?.media || []).find((item: any) => item.kind === 'cover') || null
}

export function getVisibleStartSections(profile: any) {
  return [...(profile?.startPage?.sections || [])]
    .filter((section: any) => section.enabled)
    .sort((a: any, b: any) => a.order - b.order)
}

export function buildResolvedCoachStartPage(profile: any) {
  const startPage = profile?.startPage || {}
  const startSettings = startPage.settings || {}

  return {
    enabled: startPage.enabled !== false,
    settings: {
      // Left empty when the coach has not written their own, so the page can translate them.
      headline: startSettings.headline || null,
      heroImageUrl: startSettings.heroImageUrl || null,
      intro: startSettings.intro || null,
      submitLabel: startSettings.submitLabel || null,
      loginLabel: startSettings.loginLabel || null,
      successTitle: startSettings.successTitle || null,
      successMessage: startSettings.successMessage || null
    },
    sections: getVisibleStartSections(profile),
    introBody: startPage.introBody || null,
    steps: Array.isArray(startPage.steps) ? startPage.steps : [],
    faq: Array.isArray(startPage.faq) ? startPage.faq : [],
    trustNote: startPage.trustNote || null,
    noCommitmentBody: startPage.noCommitmentBody || null,
    noCommitmentBullets: Array.isArray(startPage.noCommitmentBullets)
      ? startPage.noCommitmentBullets
      : [],
    form: {
      title: startPage.form?.title || null,
      intro: startPage.form?.intro || null,
      fields: Array.isArray(startPage.form?.fields) ? startPage.form.fields : []
    }
  }
}

export function buildCoachStartExperience(input: {
  user: any
  profile: any
  viewer?: {
    isOwner?: boolean
    isAuthenticated?: boolean
    hasActiveCoach?: boolean
    activeCoachNames?: string[]
  }
}) {
  const { user, profile, viewer } = input
  const coverImage = getCoachStartCoverImage(profile)
  const startPage = buildResolvedCoachStartPage(profile)
  const shows = (type: string) => startPage.sections.some((section: any) => section.type === type)

  return {
    coach: {
      id: user.id,
      name:
        profile?.settings?.displayName || user.name || profile?.settings?.coachingBrand || 'Coach',
      // Used in default headlines: only a name the coach chose for their public page.
      headlineName: profile?.settings?.displayName || profile?.settings?.coachingBrand || null,
      image: user.image || null,
      brand: profile?.settings?.coachingBrand || null,
      headline: profile?.settings?.headline || null,
      location: profile?.settings?.location || null,
      coverImageUrl: coverImage?.url || null,
      profileUrl: buildPublicCoachPath(profile?.settings?.slug),
      startUrl: buildPublicCoachStartPath(profile?.settings?.slug)
    },
    // Section content is stored beside the sections, so hidden sections need it removed too.
    // The form stays: the request endpoint requires its answers either way.
    startPage: {
      ...startPage,
      introBody: shows('intro') ? startPage.introBody : null,
      steps: shows('expectations') ? startPage.steps : [],
      faq: shows('faq') ? startPage.faq : [],
      trustNote: shows('proof') ? startPage.trustNote : null,
      noCommitmentBody: shows('noCommitment') ? startPage.noCommitmentBody : null,
      noCommitmentBullets: shows('noCommitment') ? startPage.noCommitmentBullets : []
    },
    proof: shows('proof')
      ? buildCoachProof(profile)
      : { specialties: [], credentials: [], testimonial: null },
    viewer: {
      isOwner: Boolean(viewer?.isOwner),
      isAuthenticated: Boolean(viewer?.isAuthenticated),
      hasActiveCoach: Boolean(viewer?.hasActiveCoach),
      activeCoachNames: viewer?.activeCoachNames || []
    }
  }
}
