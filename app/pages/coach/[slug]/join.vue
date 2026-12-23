<template>
  <div
    v-if="pending"
    class="min-h-screen bg-gray-950 flex items-center justify-center text-neutral-400"
  >
    <UIcon name="i-heroicons-arrow-path" class="w-10 h-10 animate-spin text-primary-500" />
  </div>

  <div
    v-else-if="error || !joinExperience"
    class="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center p-4"
  >
    <UCard class="w-full max-w-md">
      <div class="p-8 text-center space-y-4">
        <UIcon name="i-heroicons-exclamation-triangle" class="w-12 h-12 text-error-500 mx-auto" />
        <h1 class="text-lg font-bold">Join page unavailable</h1>
        <p class="text-sm text-neutral-500">
          {{ error?.message || 'This coach join link is invalid or expired.' }}
        </p>
        <UButton to="/join" color="primary" label="Enter an invite code" />
      </div>
    </UCard>
  </div>

  <CoachJoinPage
    v-else
    :coach="joinExperience.coach"
    :join-page="joinExperience.joinPage"
    :proof="joinExperience.proof"
    :active-invite-available="joinExperience.activeInviteAvailable"
    :session="session"
    :joining="joining"
    :signup-url="signupUrl"
    :login-url="loginUrl"
    @join="acceptJoin"
  />
</template>

<script setup lang="ts">
  import CoachJoinPage from '~/components/public/CoachJoinPage.vue'

  definePageMeta({
    layout: false
  })

  useHead({
    htmlAttrs: {
      class: 'dark'
    }
  })

  type CoachJoinExperience = {
    coach: {
      name: string
      image?: string | null
      brand?: string | null
      headline?: string | null
      coverImageUrl?: string | null
      profileUrl?: string | null
    }
    joinPage: {
      headline: string
      intro: string
      ctaLabel: string
      welcomeTitle: string
      welcomeBody?: string | null
      trustTitle: string
      trustNote: string
      unavailableMessage: string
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
  }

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
    if (!join?.coach?.name || !join.joinPage?.headline || !join.proof) return null
    return join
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

  async function acceptJoin() {
    if (!session.value) {
      await navigateTo(signupUrl.value)
      return
    }

    if (!inviteCode.value) {
      toast.add({
        title: 'No active invite available',
        description: 'Ask your coach for a fresh share link.',
        color: 'warning'
      })
      return
    }

    joining.value = true
    try {
      await $fetch<any, string & {}>(`/api/join/${inviteCode.value}`, { method: 'POST' })
      toast.add({
        title: 'Successfully connected with coach!',
        color: 'success'
      })
      router.push('/coaching/team')
    } catch (err: any) {
      toast.add({
        title: 'Failed to join: ' + (err.data?.message || 'Unknown error'),
        color: 'error'
      })
    } finally {
      joining.value = false
    }
  }
</script>
