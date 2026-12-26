<template>
  <div v-if="pending" class="public-wrap space-y-6 py-10">
    <USkeleton class="h-72 rounded-xl" />
    <USkeleton class="h-96 rounded-xl" />
  </div>

  <PublicPageMissing
    v-else-if="!publicProfile"
    :title="notFoundTitle"
    :text="t('pp_page_unavailable')"
  />

  <!-- While editing, the page stays readable beside the editor. -->
  <div v-else :class="ownerMode ? 'xl:pe-160' : ''">
    <PublicOwnerBar v-if="viewer?.isOwner" :editing="ownerMode" :path="route.path">
      <UButton
        v-if="ownerMode"
        color="neutral"
        variant="outline"
        class="min-h-11"
        @click="
          () => {
            previewMode = previewMode === 'desktop' ? 'mobile' : 'desktop'
          }
        "
      >
        {{ previewMode === 'desktop' ? t('pp_mobile_preview') : t('pp_desktop_preview') }}
      </UButton>
    </PublicOwnerBar>

    <!-- The sections follow the width of this container, so that the phone preview is true. -->
    <div class="@container" :class="previewMode === 'mobile' ? 'mx-auto max-w-md' : ''">
      <PublicPageHero
        :title="settings.displayName || author?.name || t('pp_public_profile')"
        :name="settings.displayName || author?.name || t('pp_public_profile')"
        :avatar="author?.image"
        :details="heroDetails"
        :lead="settings.headline"
        :cover-url="coverImage?.url"
        :cover-alt="coverImage?.alt || settings.displayName"
      >
        <UButton v-if="coachJoinUrl" :to="coachJoinUrl" size="xl" class="mt-8 public-action">
          {{ t('pp_work_with_me') }}
        </UButton>
      </PublicPageHero>

      <div
        v-for="(section, index) in visibleSections"
        :key="section.id"
        :class="index % 2 ? 'bg-default' : 'bg-canvas'"
      >
        <p
          v-if="ownerMode"
          class="public-wrap border-t-2 border-dashed border-primary pt-2 text-sm font-medium text-primary"
        >
          {{ formatSectionLabel(section.type) }}
        </p>

        <PublicPageSection
          v-if="section.type === 'credibility'"
          :eyebrow="section.content?.eyebrow"
          :title="sectionTitle(section, 'pp_trust_title')"
          :intro="section.intro || ownerHint('pp_trust_intro')"
        >
          <template v-if="coachJoinUrl" #aside>
            <UButton
              :to="coachJoinUrl"
              color="neutral"
              variant="outline"
              size="xl"
              class="mt-6 public-action"
            >
              {{ t('pp_start_conversation') }}
            </UButton>
          </template>

          <div class="space-y-10">
            <div v-if="shows(section, 'showSpotlight')" class="space-y-6">
              <div v-if="section.content?.spotlightBody || ownerMode">
                <h3 class="text-xl font-semibold text-highlighted">
                  {{ section.content?.spotlightTitle || t('pp_spotlight_title') }}
                </h3>
                <PublicRichText
                  :text="section.content?.spotlightBody || t('pp_spotlight_body')"
                  class="mt-3"
                />
              </div>
              <dl v-if="facts.length" class="grid gap-6 @lg:grid-cols-2">
                <div v-for="fact in facts" :key="fact.label" class="border-t border-accented pt-3">
                  <dt class="text-sm font-medium text-muted">{{ fact.label }}</dt>
                  <dd class="mt-1 text-xl font-semibold text-highlighted">{{ fact.value }}</dd>
                </div>
              </dl>
            </div>
            <p v-else-if="ownerMode" class="text-muted">{{ t('pp_enable_spotlight_hint') }}</p>

            <div v-if="section.content?.trustBullets?.length || ownerMode">
              <h3 class="mb-3 text-xl font-semibold text-highlighted">
                {{ t('pp_trust_markers') }}
              </h3>
              <PublicLineList
                :items="
                  section.content?.trustBullets?.length
                    ? section.content.trustBullets
                    : [t('pp_trust_markers_empty')]
                "
              />
            </div>

            <div
              v-if="
                shows(section, 'showSpecialties') &&
                !hasOwnSection('specialties') &&
                (settings.specialties?.length || ownerMode)
              "
            >
              <h3 class="mb-3 text-xl font-semibold text-highlighted">{{ t('specialties') }}</h3>
              <PublicTagList
                :items="
                  settings.specialties?.length
                    ? settings.specialties.slice(0, 6)
                    : [t('pp_add_specialties_hint')]
                "
              />
            </div>

            <div
              v-if="
                shows(section, 'showCredentials') &&
                !hasOwnSection('credentials') &&
                (settings.credentials?.length || ownerMode)
              "
            >
              <h3 class="mb-3 text-xl font-semibold text-highlighted">{{ t('credentials') }}</h3>
              <PublicLineList
                :items="
                  settings.credentials?.length
                    ? settings.credentials.slice(0, 4)
                    : [t('pp_add_credentials_hint')]
                "
              />
            </div>

            <template v-if="shows(section, 'showSocialProof') && !hasOwnSection('testimonials')">
              <PublicQuote
                v-if="testimonials.length"
                :quote="testimonials[0].quote"
                :name="testimonials[0].authorName || t('pp_athlete')"
                :role="testimonials[0].authorRole"
              />
              <p v-else-if="ownerMode" class="text-muted">{{ t('pp_add_testimonial_hint') }}</p>
            </template>
          </div>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'about' || section.type === 'story'"
          :title="sectionTitle(section, section.type === 'about' ? 'pp_sec_about' : 'pp_story')"
          :intro="section.intro"
        >
          <PublicRichText :text="settings.bio || t('empty_section')" />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'specialties'"
          :title="sectionTitle(section, 'specialties')"
          :intro="section.intro"
        >
          <PublicTagList
            :items="settings.specialties?.length ? settings.specialties : [t('pp_add_items_hint')]"
          />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'credentials'"
          :title="sectionTitle(section, 'credentials')"
          :intro="section.intro"
        >
          <PublicLineList
            :items="settings.credentials?.length ? settings.credentials : [t('pp_add_items_hint')]"
          />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'faq'"
          :title="sectionTitle(section, 'faq')"
          :intro="section.intro"
        >
          <PublicFaqList
            :items="
              section.content?.items?.length
                ? section.content.items
                : [{ question: t('pp_faq_empty_q'), answer: t('pp_faq_empty_a') }]
            "
          />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'testimonials'"
          wide
          :title="sectionTitle(section, 'pp_testimonials')"
          :intro="section.intro"
        >
          <div v-if="testimonials.length" class="grid gap-8 @2xl:grid-cols-2">
            <PublicQuote
              v-for="item in testimonials"
              :key="item.id"
              :quote="item.quote"
              :name="item.authorName || t('pp_client')"
              :role="item.authorRole"
            />
          </div>
          <p v-else class="text-muted">{{ t('pp_testimonials_empty_quote') }}</p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'gallery'"
          wide
          :title="sectionTitle(section, 'pp_gallery')"
          :intro="section.intro"
        >
          <div v-if="galleryImages.length" class="grid gap-6 @lg:grid-cols-2 @4xl:grid-cols-3">
            <figure v-for="item in galleryImages" :key="item.id">
              <img
                :src="item.url"
                :alt="item.alt || sectionTitle(section, 'pp_gallery')"
                loading="lazy"
                class="aspect-[4/3] w-full rounded-xl object-cover"
              />
              <figcaption v-if="item.caption" class="mt-2 text-sm break-words text-muted">
                {{ item.caption }}
              </figcaption>
            </figure>
          </div>
          <p v-else class="text-muted">{{ t('pp_gallery_empty_caption') }}</p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'videoIntro'"
          :title="sectionTitle(section, 'pp_video_intro')"
          :intro="section.intro"
        >
          <iframe
            v-if="videoEmbedUrl(section)"
            :src="videoEmbedUrl(section)!"
            :title="sectionTitle(section, 'pp_video_intro')"
            class="aspect-video w-full rounded-xl bg-black"
            allow="
              accelerometer;
              autoplay;
              clipboard-write;
              encrypted-media;
              gyroscope;
              picture-in-picture;
              web-share;
            "
            allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"
          />
          <p v-else class="text-muted">{{ t('pp_video_empty') }}</p>
          <p v-if="section.content?.caption" class="mt-4 text-muted">
            {{ section.content.caption }}
          </p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'featuredPlans'"
          wide
          :title="sectionTitle(section, 'pp_featured_plans')"
          :intro="section.intro"
        >
          <PublicFeaturedPlanShowcase v-if="featuredPlans.length" :plans="featuredPlans" />
          <p v-else class="text-muted">
            {{ t('pp_select_plans_hint') }}
          </p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'allPlans'"
          :title="sectionTitle(section, 'pp_all_plans')"
          :intro="section.intro"
        >
          <ul v-if="remainingPlans.length">
            <li
              v-for="plan in remainingPlans"
              :key="plan.id"
              class="border-t border-default last:border-b"
            >
              <NuxtLink
                :to="plan.slug ? buildPublicPlanPath(plan) : '#'"
                class="group flex items-center justify-between gap-4 py-5"
              >
                <span class="min-w-0">
                  <span
                    class="block text-lg font-semibold break-words text-highlighted underline-offset-4 group-hover:underline"
                    >{{ plan.name }}</span
                  >
                  <span
                    v-if="plan.publicHeadline || plan.publicDescription"
                    class="mt-1 block break-words text-muted"
                    >{{ plan.publicHeadline || plan.publicDescription }}</span
                  >
                </span>
                <UIcon name="i-ph-arrow-right-bold" class="size-5 shrink-0 text-primary" />
              </NuxtLink>
            </li>
          </ul>
          <p v-else class="text-muted">{{ t('pp_select_plans_hint') }}</p>
        </PublicPageSection>

        <PublicClosingBand
          v-else-if="section.type === 'footerCta'"
          :title="section.headline || t('footer_title')"
          :intro="section.intro || ownerHint('pp_footer_coach_intro')"
        >
          <UButton v-if="coachJoinUrl" :to="coachJoinUrl" size="xl" class="public-action">
            {{ section.content?.buttonLabel || t('pp_work_with_me') }}
          </UButton>
        </PublicClosingBand>

        <PublicPageSection
          v-else-if="section.type === 'highlights'"
          wide
          :title="sectionTitle(section, 'pp_highlights')"
          :intro="section.intro"
        >
          <dl v-if="highlights.length" class="grid gap-8 @lg:grid-cols-2 @4xl:grid-cols-3">
            <div
              v-for="item in highlights"
              :key="item.id"
              class="border-t-2 border-inverted pt-4 break-words"
            >
              <dt class="font-semibold" :class="item.value ? 'text-muted' : 'text-highlighted'">
                {{ item.title }}
              </dt>
              <dd v-if="item.value" class="mt-1 text-3xl font-semibold text-highlighted">
                {{ item.value }}
              </dd>
              <dd v-if="item.description" class="mt-2 text-muted">{{ item.description }}</dd>
            </div>
          </dl>
          <p v-else class="text-muted">{{ t('pp_highlights_empty_title') }}</p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'achievements'"
          :title="sectionTitle(section, 'pp_achievements')"
          :intro="section.intro"
        >
          <ul v-if="achievements.length">
            <li
              v-for="item in achievements"
              :key="item.id"
              class="flex gap-5 border-t border-default py-4"
            >
              <span class="w-12 shrink-0 pt-0.5 font-medium break-words text-muted tabular-nums">{{
                item.year
              }}</span>
              <div class="min-w-0 break-words">
                <h3 class="text-lg font-semibold text-highlighted">{{ item.title }}</h3>
                <p v-if="item.description" class="mt-1 text-muted">{{ item.description }}</p>
              </div>
            </li>
          </ul>
          <p v-else class="text-muted">{{ t('pp_achievements_empty_title') }}</p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'links' || section.type === 'socials'"
          :title="sectionTitle(section, section.type === 'links' ? 'pp_links' : 'pp_socials')"
          :intro="section.intro"
        >
          <div v-if="linksOf(section).length" class="flex flex-wrap gap-3">
            <UButton
              v-for="link in linksOf(section)"
              :key="link.url"
              :href="link.url"
              target="_blank"
              rel="noopener noreferrer"
              color="neutral"
              variant="outline"
              size="xl"
              class="public-action max-w-full"
            >
              {{ link.label }}
            </UButton>
          </div>
          <p v-else class="text-muted">{{ t('pp_add_links_hint') }}</p>
        </PublicPageSection>

        <PublicContactSection
          v-else-if="section.type === 'contact'"
          :role="role"
          :slug="slug"
          :title="sectionTitle(section, 'pp_contact')"
          :intro="section.intro"
          :content="section.content || {}"
          :owner-mode="ownerMode"
        />
      </div>
    </div>

    <PublicProfileEditorRail
      v-if="viewer?.isOwner && editableProfile"
      v-model:profile="editableProfile"
      :open="ownerMode"
      :role="role"
      :available-plans="availablePlans"
      :validation-errors="validationErrors"
      :saving="saving"
      :uploading="uploading"
      @close="closeEditMode"
      @save="saveProfile"
      @upload="handleUpload"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { buildPublicCoachStartPath } from '#shared/public-presence'
  import { buildPublicPlanPath } from '#shared/public-plans'
  import {
    collectDraftProfileUrls,
    formatPublicPresenceApiError,
    getFirstValidationMessage,
    validatePublicProfileDraft
  } from '~/utils/publicPresenceValidation'
  import { toSafeLinkUrl } from '../../../shared/safe-url'
  import { getYouTubeEmbedUrl } from '~/utils/strengthExerciseLibrary'
  import PublicClosingBand from './PublicClosingBand.vue'
  import PublicContactSection from './PublicContactSection.vue'
  import PublicFaqList from './PublicFaqList.vue'
  import PublicFeaturedPlanShowcase from './PublicFeaturedPlanShowcase.vue'
  import PublicLineList from './PublicLineList.vue'
  import PublicOwnerBar from './PublicOwnerBar.vue'
  import PublicPageHero from './PublicPageHero.vue'
  import PublicPageMissing from './PublicPageMissing.vue'
  import PublicPageSection from './PublicPageSection.vue'
  import PublicQuote from './PublicQuote.vue'
  import PublicRichText from './PublicRichText.vue'
  import PublicTagList from './PublicTagList.vue'
  const PublicProfileEditorRail = defineAsyncComponent(
    () => import('./PublicProfileEditorRail.vue')
  )

  const { serverError, serverText } = useServerMessage()

  const { t } = useTranslate('public-coach')
  const { t: tCommon } = useTranslate('common')
  const { enumLabel } = useEnumLabel()
  const validationText = (key: string) => tCommon.value(key)

  const props = defineProps<{
    role: 'coach' | 'athlete'
  }>()

  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const runtimeConfig = useRuntimeConfig()
  const requestUrl = useRequestURL()
  const attemptedSave = ref(false)
  const slug = computed(() => route.params.slug as string)
  const publicEndpoint = computed(() =>
    props.role === 'coach'
      ? `/api/public/coaches/${slug.value}`
      : `/api/public/athletes/${slug.value}`
  )
  const privateEndpoint = computed(() =>
    props.role === 'coach' ? '/api/profile/public/coach' : '/api/profile/public/athlete'
  )
  const storedProfileUrls = ref<Set<string>>(new Set())

  const validationErrors = computed(() =>
    attemptedSave.value && editableProfile.value
      ? validatePublicProfileDraft(
          editableProfile.value,
          props.role,
          validationText,
          storedProfileUrls.value
        )
      : {}
  )

  const {
    data,
    pending,
    error: publicError,
    refresh
  } = await useFetch(publicEndpoint, {
    key: () => `${props.role}-public-profile-${slug.value}`
  })

  if (import.meta.server && !(data.value as any)?.profile) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, publicError.value?.statusCode ?? 404)
  }

  const notFoundTitle = computed(() =>
    t.value(props.role === 'coach' ? 'pp_coach_not_found' : 'pp_athlete_not_found')
  )
  const publicProfile = computed(() => (data.value as any)?.profile || null)
  const viewer = computed(() => (data.value as any)?.viewer || null)
  const author = computed(() => (data.value as any)?.author || null)
  const availablePlans = computed(() => (data.value as any)?.plans || [])
  const featuredPlans = computed(() => (data.value as any)?.featuredPlans || [])
  const remainingPlans = computed(() => (data.value as any)?.remainingPlans || [])
  const ownerMode = computed(() => viewer.value?.isOwner && route.query.edit === '1')
  const previewMode = ref<'desktop' | 'mobile'>('desktop')
  const editableProfile = ref<any>(null)
  let ownerDraftLoaded = false
  let draftRequest = 0
  const saving = ref(false)
  const uploading = ref(false)

  watch(
    [ownerMode, viewer, publicProfile],
    async () => {
      const request = ++draftRequest
      if (!ownerMode.value) {
        ownerDraftLoaded = false
        editableProfile.value = publicProfile.value ? structuredClone(publicProfile.value) : null
        return
      }

      if (viewer.value?.isOwner) {
        if (saving.value && ownerDraftLoaded) return
        // The public copy leaves out hidden sections, so saving it would erase their content.
        if (!ownerDraftLoaded) editableProfile.value = null
        // The session cookie is not forwarded from the server render.
        if (import.meta.server) return
        try {
          const response = await $fetch<any, string & {}>(privateEndpoint.value)
          if (request !== draftRequest) return
          editableProfile.value = structuredClone((response as any).profile)
          storedProfileUrls.value = collectDraftProfileUrls((response as any).profile)
          ownerDraftLoaded = true
          if (props.role === 'coach' && (response as any).availablePlans && data.value) {
            ;(data.value as any).plans = (response as any).availablePlans
          }
        } catch (error: any) {
          if (request !== draftRequest) return
          toast.add({
            title: t.value('toast_load_title'),
            description: serverText(
              formatPublicPresenceApiError(error, t.value('toast_load_desc'))
            ),
            color: 'error'
          })
        }
      }
    },
    { immediate: true }
  )

  const resolvedProfile = computed(() =>
    ownerMode.value ? editableProfile.value : publicProfile.value
  )
  const coachJoinUrl = computed(() =>
    props.role === 'coach' ? buildPublicCoachStartPath(resolvedProfile.value?.settings?.slug) : null
  )
  const visibleSections = computed(() => {
    const sections = [...(resolvedProfile.value?.sections || [])]
      .filter((section: any) => section.enabled && section.type !== 'hero')
      .filter((section: any) => ownerMode.value || hasContent(section))
      .sort((a: any, b: any) => a.order - b.order)
    // Right under the hero, the closing button would only repeat the one above it.
    return !ownerMode.value && sections[0]?.type === 'footerCta' ? sections.slice(1) : sections
  })

  const coverImage = computed(
    () => resolvedProfile.value?.media?.find((image: any) => image.kind === 'cover') || null
  )
  const galleryImages = computed(() =>
    [...(resolvedProfile.value?.media || [])]
      .filter((image: any) => image.kind === 'gallery')
      .sort((a: any, b: any) => a.order - b.order)
  )
  const canonicalUrl = computed(
    () =>
      `${String(runtimeConfig.public.siteUrl || requestUrl.origin).replace(/\/$/, '')}/${props.role}/${slug.value}`
  )

  useSeoMeta({
    title: () =>
      resolvedProfile.value?.settings?.seoTitle ||
      resolvedProfile.value?.settings?.displayName ||
      author.value?.name ||
      notFoundTitle.value,
    description: () =>
      resolvedProfile.value?.settings?.seoDescription ||
      resolvedProfile.value?.settings?.bio ||
      t.value(props.role === 'coach' ? 'pp_seo_coach_desc' : 'pp_seo_athlete_desc')
  })

  useHead(() => ({
    link: [{ rel: 'canonical', href: canonicalUrl.value }]
  }))

  function formatSectionLabel(type: string) {
    return (
      (
        {
          hero: t.value('pp_sec_hero'),
          credibility: t.value('pp_sec_credibility'),
          about: t.value('pp_sec_about'),
          specialties: t.value('specialties'),
          credentials: t.value('credentials'),
          faq: t.value('faq'),
          testimonials: t.value('pp_testimonials'),
          gallery: t.value('pp_gallery'),
          videoIntro: t.value('pp_video_intro'),
          socials: t.value('pp_socials'),
          featuredPlans: t.value('pp_featured_plans'),
          allPlans: t.value('pp_all_plans'),
          footerCta: t.value('pp_footer_cta'),
          contact: t.value('pp_contact'),
          story: t.value('pp_story'),
          highlights: t.value('pp_highlights'),
          achievements: t.value('pp_achievements'),
          links: t.value('pp_links')
        } as Record<string, string>
      )[type] || type
    )
  }

  const settings = computed(() => resolvedProfile.value?.settings || {})
  const testimonials = computed(() => resolvedProfile.value?.testimonials || [])
  const highlights = computed(() => resolvedProfile.value?.highlights || [])
  const achievements = computed(() => resolvedProfile.value?.achievements || [])

  const heroDetails = computed(() =>
    [
      settings.value.coachingBrand,
      settings.value.location,
      ...(props.role === 'athlete' ? settings.value.focusSports || [] : [])
    ]
      .filter(Boolean)
      .join(' · ')
  )

  const facts = computed(() => {
    const plans = availablePlans.value
    const sports = [
      ...new Set(plans.map((plan: any) => enumLabel(plan.primarySport)).filter(Boolean))
    ]
    return [
      plans.length ? { label: t.value('pp_published_plans'), value: String(plans.length) } : null,
      sports.length ? { label: t.value('pp_sports_covered'), value: sports.join(', ') } : null
    ].filter((fact) => fact !== null)
  })

  function sectionTitle(section: any, fallbackKey: string) {
    return section.headline || section.title || t.value(fallbackKey)
  }

  /** Advice for the owner in place of a text they have not written. Visitors never see it. */
  function ownerHint(key: string) {
    return ownerMode.value ? t.value(key) : null
  }

  function shows(section: any, setting: string) {
    return section.content?.[setting] !== false
  }

  /** Visitors see each list once: in its own section, when the page has one. */
  function hasOwnSection(type: string) {
    return !ownerMode.value && visibleSections.value.some((section: any) => section.type === type)
  }

  function videoEmbedUrl(section: any) {
    return getYouTubeEmbedUrl(section.content?.videoUrl)
  }

  function linksOf(section: any): Array<{ label: string; url: string }> {
    const { websiteUrl, socialLinks } = settings.value
    const safeWebsiteUrl = toSafeLinkUrl(websiteUrl)
    const website = safeWebsiteUrl
      ? [{ label: section.content?.websiteLabel || t.value('pp_website'), url: safeWebsiteUrl }]
      : []
    const safeSocialLinks = (socialLinks || [])
      .map((link: any) => ({ ...link, url: toSafeLinkUrl(link?.url) }))
      .filter((link: any): link is { label: string; url: string } => Boolean(link.url))
    return [...website, ...safeSocialLinks]
  }

  /** The owner sees every switched-on section, visitors only those with something in them. */
  function hasContent(section: any): boolean {
    const content = section.content || {}
    switch (section.type) {
      case 'credibility':
        return Boolean(
          (shows(section, 'showSpotlight') && (content.spotlightBody || facts.value.length)) ||
          (shows(section, 'showSpecialties') && settings.value.specialties?.length) ||
          (shows(section, 'showCredentials') && settings.value.credentials?.length) ||
          (shows(section, 'showSocialProof') && testimonials.value.length) ||
          content.trustBullets?.length ||
          section.headline ||
          section.intro
        )
      case 'about':
      case 'story':
        return Boolean(settings.value.bio)
      case 'specialties':
        return Boolean(settings.value.specialties?.length)
      case 'credentials':
        return Boolean(settings.value.credentials?.length)
      case 'faq':
        return Boolean(content.items?.length)
      case 'testimonials':
        return testimonials.value.length > 0
      case 'gallery':
        return galleryImages.value.length > 0
      case 'videoIntro':
        return Boolean(videoEmbedUrl(section))
      case 'featuredPlans':
        return featuredPlans.value.length > 0
      case 'allPlans':
        return remainingPlans.value.length > 0
      case 'footerCta':
        return Boolean(coachJoinUrl.value)
      case 'highlights':
        return highlights.value.length > 0
      case 'achievements':
        return achievements.value.length > 0
      case 'links':
      case 'socials':
        return linksOf(section).length > 0
      case 'contact':
        return Boolean(content.formEnabled || content.methods?.some((item: any) => item?.value))
      default:
        return false
    }
  }

  async function saveProfile() {
    if (saving.value || !editableProfile.value) return
    attemptedSave.value = true
    if (Object.keys(validationErrors.value).length) {
      toast.add({
        title: t.value('toast_check_form'),
        description: getFirstValidationMessage(validationErrors.value, validationText),
        color: 'warning'
      })
      return
    }

    saving.value = true
    try {
      const response = await $fetch<any, string & {}>(privateEndpoint.value, {
        method: 'PATCH',
        body: editableProfile.value
      })
      editableProfile.value = structuredClone((response as any).profile)
      storedProfileUrls.value = collectDraftProfileUrls(response.profile)
      attemptedSave.value = false
      await refresh()
      toast.add({
        title: t.value('pp_page_saved'),
        description: t.value('pp_page_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('toast_save_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('pp_save_page_failed'))
        ),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  async function handleUpload(kind: 'cover' | 'gallery', file: File) {
    uploading.value = true
    try {
      const formData = new FormData()
      formData.append('file', file)
      const result = await $fetch<any, string & {}>('/api/storage/upload', {
        method: 'POST',
        body: formData
      })
      const mediaItem = {
        id: `${kind}-${Math.random().toString(36).slice(2, 10)}`,
        type: 'upload',
        url: (result as any).url,
        alt: editableProfile.value?.settings?.displayName || '',
        caption: null,
        kind,
        order: kind === 'gallery' ? galleryImages.value.length : 0
      }
      if (kind === 'cover') {
        editableProfile.value.media = [
          ...editableProfile.value.media.filter((image: any) => image.kind !== 'cover'),
          mediaItem
        ]
      } else {
        editableProfile.value.media.push(mediaItem)
      }
    } catch (error: any) {
      toast.add({
        title: t.value('toast_upload_failed'),
        description: serverError(error) || t.value('toast_upload_failed_desc'),
        color: 'error'
      })
    } finally {
      uploading.value = false
    }
  }

  function closeEditMode() {
    router.push({ path: route.path, query: { ...route.query, edit: undefined } })
  }
</script>
