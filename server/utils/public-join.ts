import { buildPublicCoachPath, buildPublicCoachJoinPath } from '../../shared/public-presence'

export function getCoachCoverImage(profile: any) {
  return (profile?.media || []).find((item: any) => item.kind === 'cover') || null
}

/** Proof comes from the coach profile, so a section switched off there leaves it out here. */
export function buildCoachProof(profile: any) {
  const isVisible = (type: string) =>
    (profile?.sections || []).some(
      (section: any) => section.enabled && (section.type === type || section.type === 'credibility')
    )

  return {
    specialties: isVisible('specialties') ? profile?.settings?.specialties || [] : [],
    credentials: isVisible('credentials') ? profile?.settings?.credentials || [] : [],
    testimonial: isVisible('testimonials') ? profile?.testimonials?.[0] || null : null
  }
}

export function buildResolvedCoachJoinPage(profile: any) {
  const joinPage = profile?.joinPage || {}

  return {
    enabled: Boolean(joinPage.enabled),
    // Left empty when the coach has not written their own, so the page can translate them.
    headline: joinPage.headline || null,
    intro: joinPage.intro || null,
    ctaLabel: joinPage.ctaLabel || null,
    welcomeTitle: joinPage.welcomeTitle || null,
    welcomeBody: joinPage.welcomeBody || null,
    trustTitle: joinPage.trustTitle || null,
    trustNote: joinPage.trustNote || null,
    unavailableMessage: joinPage.unavailableMessage || null,
    steps: Array.isArray(joinPage.steps) ? joinPage.steps : [],
    faq: Array.isArray(joinPage.faq) ? joinPage.faq : []
  }
}

export function buildCoachJoinExperience(input: {
  user: any
  profile: any
  inviteCode?: string | null
  activeInviteAvailable: boolean
}) {
  const { user, profile, inviteCode, activeInviteAvailable } = input
  const coverImage = getCoachCoverImage(profile)
  const resolvedJoinPage = buildResolvedCoachJoinPage(profile)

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
      joinUrl: buildPublicCoachJoinPath(profile?.settings?.slug)
    },
    joinPage: resolvedJoinPage,
    proof: buildCoachProof(profile),
    activeInviteCode: inviteCode || null,
    activeInviteAvailable
  }
}
