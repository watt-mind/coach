<template>
  <div class="@container">
    <PublicPageHero
      show-name
      :title="copy.headline"
      :name="coach.name"
      :avatar="coach.image"
      :details="coach.brand || coach.headline"
      :lead="copy.intro"
      :cover-url="coach.coverImageUrl"
      :cover-alt="coach.name"
    >
      <p
        v-if="!activeInviteAvailable"
        class="mt-6 max-w-[56ch] border-l-2 border-warning pl-4 text-toned"
      >
        {{ copy.unavailableMessage }}
      </p>

      <p v-if="isOwnPage" class="mt-6 max-w-[56ch] border-l-2 border-warning pl-4 text-toned">
        {{ t('join_own_page') }}
      </p>

      <div v-else class="mt-8 flex flex-wrap gap-3">
        <UButton
          v-if="canJoinNow"
          size="xl"
          class="public-action"
          :loading="joining"
          @click="
            () => {
              void emit('join')
            }
          "
        >
          {{ session ? copy.ctaLabel : t('join_create_to_join') }}
        </UButton>
        <UButton v-else :to="fallbackJoinUrl" size="xl" class="public-action">
          {{ t('join_create_account') }}
        </UButton>
        <UButton
          v-if="!session"
          :to="loginUrl"
          color="neutral"
          variant="outline"
          size="xl"
          class="public-action"
          @click="
            () => {
              void emit('logIn')
            }
          "
        >
          {{ t('log_in_instead') }}
        </UButton>
        <UButton
          v-else-if="coach.profileUrl"
          :to="coach.profileUrl"
          color="neutral"
          variant="outline"
          size="xl"
          class="public-action"
        >
          {{ t('view_coach_page') }}
        </UButton>
        <UButton
          v-if="session"
          to="/dashboard"
          color="neutral"
          variant="ghost"
          size="xl"
          class="public-action"
        >
          {{ t('not_now') }}
        </UButton>
      </div>

      <p v-if="inviteReservedEmail" class="mt-6 break-words text-toned">
        {{ t('join_reserved_for', { email: inviteReservedEmail }) }}
      </p>
    </PublicPageHero>

    <PublicPageSection :title="copy.welcomeTitle">
      <PublicRichText :text="copy.welcomeBody" />
    </PublicPageSection>

    <PublicPageSection wide class="bg-default" :title="t('what_happens_next')">
      <PublicStepList :steps="visibleSteps" />
    </PublicPageSection>

    <PublicPageSection :title="copy.trustTitle" :intro="copy.trustNote">
      <div class="space-y-10">
        <PublicCoachProof :proof="proof" />
      </div>
    </PublicPageSection>

    <PublicPageSection v-if="joinPage.faq.length" class="bg-default" :title="t('faq')">
      <PublicFaqList :items="joinPage.faq" />
    </PublicPageSection>

    <PublicClosingBand
      v-if="!isOwnPage"
      :title="t('ready_title')"
      :intro="session ? t('ready_signed_in') : t('ready_signed_out')"
    >
      <UButton
        v-if="canJoinNow"
        size="xl"
        class="public-action"
        :loading="joining"
        @click="
          () => {
            void emit('join')
          }
        "
      >
        {{ session ? copy.ctaLabel : t('join_create_to_join') }}
      </UButton>
      <UButton v-else :to="fallbackJoinUrl" size="xl" class="public-action">
        {{ t('join_create_account') }}
      </UButton>
    </PublicClosingBand>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import { coachDefaultText } from '~/utils/coachDefaultText'
  import { buildDefaultCoachPublicProfile } from '~~/shared/public-presence'
  import PublicClosingBand from './PublicClosingBand.vue'
  import PublicCoachProof from './PublicCoachProof.vue'
  import PublicFaqList from './PublicFaqList.vue'
  import PublicPageHero from './PublicPageHero.vue'
  import PublicPageSection from './PublicPageSection.vue'
  import PublicRichText from './PublicRichText.vue'
  import PublicStepList from './PublicStepList.vue'

  const props = defineProps<{
    coach: {
      name: string
      headlineName?: string | null
      image?: string | null
      brand?: string | null
      headline?: string | null
      coverImageUrl?: string | null
      profileUrl?: string | null
    }
    joinPage: {
      headline?: string | null
      intro?: string | null
      ctaLabel?: string | null
      welcomeTitle?: string | null
      welcomeBody?: string | null
      trustTitle?: string | null
      trustNote?: string | null
      unavailableMessage?: string | null
      steps: Array<{ id: string; title: string; description: string }>
      faq: Array<{ id: string; question: string; answer: string }>
    }
    proof: {
      specialties: string[]
      credentials: string[]
      testimonial?: {
        quote: string
        authorName: string
        authorRole?: string | null
      } | null
    }
    activeInviteAvailable: boolean
    /** The coach looking at their own page has nobody to join. */
    isOwnPage?: boolean
    session?: any
    joining?: boolean
    inviteReservedEmail?: string | null
    signupUrl: string
    loginUrl: string
  }>()

  const emit = defineEmits<{
    join: []
    logIn: []
  }>()

  const { t } = useTranslate('public-coach')

  // Texts the coach has not written themselves
  const copy = computed(() => {
    const page = props.joinPage
    const name = props.coach.headlineName
    return {
      headline:
        page.headline ||
        (name ? t.value('join_default_headline', { coach: name }) : t.value('join_badge')),
      intro: page.intro || t.value('join_default_intro'),
      ctaLabel: page.ctaLabel || t.value('join_default_cta'),
      welcomeTitle: page.welcomeTitle || t.value('join_default_welcome_title'),
      welcomeBody: page.welcomeBody || t.value('join_default_welcome_body'),
      trustTitle: page.trustTitle || t.value('join_default_trust_title'),
      trustNote: page.trustNote || t.value('join_default_trust_note'),
      unavailableMessage: page.unavailableMessage || t.value('join_default_unavailable')
    }
  })

  useSeoMeta({ title: () => copy.value.headline, description: () => copy.value.intro })
  const canJoinNow = computed(() => Boolean(props.activeInviteAvailable))
  const fallbackJoinUrl = computed(() => props.signupUrl)

  // A signed-in visitor has an account already. Only the untouched default step is
  // left out: a step the coach rewrote is their own copy.
  const defaultAccountStep = buildDefaultCoachPublicProfile().joinPage.steps[0]!
  const visibleSteps = computed(() =>
    (props.session
      ? props.joinPage.steps.filter(
          (step) =>
            step.id !== defaultAccountStep.id ||
            step.title !== defaultAccountStep.title ||
            step.description !== defaultAccountStep.description
        )
      : props.joinPage.steps
    ).map((step) => ({
      id: step.id,
      title: coachDefaultText(t.value, step.id, 'title', step.title),
      description: coachDefaultText(t.value, step.id, 'description', step.description)
    }))
  )
</script>
