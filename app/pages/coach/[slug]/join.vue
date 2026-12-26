<template>
  <div v-if="pending" class="public-wrap flex justify-center py-24">
    <UIcon name="i-ph-circle-notch-bold" class="size-10 animate-spin text-primary" />
  </div>

  <PublicPageMissing
    v-else-if="error || !joinExperience"
    :title="t('join_unavailable_title')"
    :text="(error?.data as { message?: string } | undefined)?.message || t('join_unavailable_desc')"
  >
    <UButton :to="localePath('/')" size="xl" class="public-action" :label="t('go_home')" />
  </PublicPageMissing>

  <CoachJoinPage
    v-else
    :coach="joinExperience.coach"
    :join-page="joinExperience.joinPage"
    :proof="joinExperience.proof"
    :active-invite-available="joinExperience.activeInviteAvailable"
    :is-own-page="Boolean(joinPayload?.viewer?.isOwner)"
    :is-connected="Boolean(joinPayload?.viewer?.isConnected)"
    :session="session"
    :joining="joining"
    :signup-url="signupUrl"
    :login-url="loginUrl"
    @join="acceptJoin"
    @log-in="rememberInvite"
  />
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { rememberPendingJoin } from '~/utils/pending-join'
  import CoachJoinPage from '~/components/public/CoachJoinPage.vue'
  import PublicPageMissing from '~/components/public/PublicPageMissing.vue'

  const { serverError } = useServerMessage()

  definePageMeta({
    layout: 'public',
    startInPage: true
  })

  type CoachJoinExperience = {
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
    activeInviteCode: string | null
    activeInviteAvailable: boolean
  }

  type CoachJoinResponse = {
    join: CoachJoinExperience
    viewer?: { isOwner: boolean; isConnected: boolean }
  }

  const { t } = useTranslate('public-coach')
  const localePath = useLocalePath()
  const route = useRoute()
  // Forwards the session cookie on the server render, so owners get their own page.
  const requestFetch = useRequestFetch()
  const router = useRouter()
  const toast = useToast()
  const { data: session } = useAuth()

  const slug = computed(() => route.params.slug as string)
  const joining = ref(false)

  const {
    data: joinPayload,
    pending,
    error
  } = await useAsyncData(
    () => `coach-join-${slug.value}`,
    async (): Promise<CoachJoinResponse> => {
      // Widen the request generic so Nitro does not compare this dynamic URL to every route.
      return requestFetch<CoachJoinResponse, string & {}>(`/api/public/coaches/${slug.value}/join`)
    },
    { watch: [slug] }
  )

  const joinExperience = computed((): CoachJoinExperience | null => {
    const join = joinPayload.value?.join
    if (!join?.coach?.name || !join.joinPage || !join.proof) return null
    return join
  })

  if (import.meta.server && !joinExperience.value) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, 404)
  }

  useSeoMeta({
    title: () => (joinExperience.value ? undefined : t.value('join_unavailable_title'))
  })

  const inviteCode = computed(() => joinExperience.value?.activeInviteCode || null)

  const callbackPath = computed(() => {
    if (inviteCode.value) {
      return `/join/${inviteCode.value}?accept=1`
    }
    return `/coach/${slug.value}/join`
  })

  const signupUrl = computed(() => `/join?callbackUrl=${encodeURIComponent(callbackPath.value)}`)
  const loginUrl = computed(() => `/login?callbackUrl=${encodeURIComponent(callbackPath.value)}`)

  function rememberInvite() {
    if (inviteCode.value) rememberPendingJoin(inviteCode.value)
  }

  async function acceptJoin() {
    if (!session.value) {
      rememberInvite()
      await navigateTo(signupUrl.value)
      return
    }

    if (!inviteCode.value) {
      toast.add({
        title: t.value('join_no_invite_title'),
        description: t.value('join_no_invite_desc'),
        color: 'warning'
      })
      return
    }

    joining.value = true
    try {
      await $fetch<any, string & {}>(`/api/join/${inviteCode.value}`, { method: 'POST' })
      // Coaching pages in the menu depend on it
      void useUserStore().fetchUser(true)
      toast.add({
        title: t.value('join_success'),
        color: 'success'
      })
      router.push('/coaching/team')
    } catch (err: any) {
      toast.add({
        title: t.value('join_failed', {
          message: serverError(err) || t.value('unknown_error')
        }),
        color: 'error'
      })
    } finally {
      joining.value = false
    }
  }
</script>
