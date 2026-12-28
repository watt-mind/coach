<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { rememberPendingJoin, takePendingJoin } from '~/utils/pending-join'
  import CoachJoinPage from '~/components/public/CoachJoinPage.vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('coaching')
  const { t: tp } = useTranslate('public-coach')

  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { data: session } = useAuth()
  const localePath = useLocalePath()
  const { enumLabel } = useEnumLabel()

  // Public invite landing page: reachable signed-out *and* signed-in, so it must
  // not pick up the `guest` middleware (which bounces authenticated visitors to
  // /dashboard).
  definePageMeta({
    layout: 'public',
    startInPage: true,
    auth: false
  })

  const code = computed(() => (route.params.code as string)?.toUpperCase())
  // Read-only GET during SSR so link previews get metadata without consuming or accepting the invite.
  const {
    data: invite,
    pending: loading,
    error: fetchError
  } = await (useFetch as any)(() => `/api/join/${code.value}`, {
    key: () => `join-invite-${code.value}`
  })

  if (import.meta.server && (!invite.value || fetchError.value)) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, fetchError.value?.statusCode ?? 404)
  }

  const error = computed(() =>
    fetchError.value
      ? serverError(fetchError.value) ||
        t.value('join_error_default', 'Invalid or expired invitation code.')
      : null
  )
  const joining = ref(false)
  // Deliberately not reactive: one automatic attempt per visit, so a failure can't retrigger it.
  let autoAcceptAttempted = false
  const brandedJoin = computed(
    () =>
      invite.value?.type === 'ATHLETE_INVITE' &&
      invite.value?.coachJoin &&
      !invite.value?.isOwnInvite
  )
  const inviteTitle = computed(() =>
    invite.value?.type === 'TEAM'
      ? t.value('join_title_team', 'Join team')
      : invite.value?.type === 'COACHING'
        ? t.value('join_title_athlete', 'Connect with athlete')
        : t.value('join_title_coach', 'Connect with coach')
  )
  // The branded page names itself after the coach.
  useSeoMeta({
    title: () =>
      brandedJoin.value
        ? undefined
        : error.value
          ? t.value('join_not_found_title', 'Invitation not found')
          : invite.value
            ? // An athlete without a name is shown by email address, which must not reach link previews.
              invite.value.type === 'COACHING'
              ? inviteTitle.value
              : `${inviteTitle.value}: ${invite.value.name}`
            : undefined
  })
  const signupUrl = computed(
    () => `/join?callbackUrl=${encodeURIComponent(`/join/${code.value}?accept=1`)}`
  )
  const loginUrl = computed(
    () => `/login?callbackUrl=${encodeURIComponent(`/join/${code.value}?accept=1`)}`
  )

  async function acceptJoin() {
    if (!session.value) {
      rememberPendingJoin(code.value)
      await navigateTo(brandedJoin.value ? signupUrl.value : loginUrl.value)
      return
    }

    joining.value = true
    try {
      const response: any = await $fetch<any, string & {}>(`/api/join/${code.value}`, {
        method: 'POST'
      })
      // Coaching pages in the menu depend on it
      void useUserStore().fetchUser(true)

      toast.add({
        title:
          response.type === 'TEAM'
            ? t.value('join_toast_team', 'Successfully joined the team!')
            : response.type === 'COACHING'
              ? t.value('join_toast_coaching', 'Athlete connected!')
              : t.value('join_toast_coach', 'Successfully connected with coach!'),
        color: 'success'
      })

      if (response.type === 'TEAM' && response.teamId) {
        router.push(`/coaching/teams/${response.teamId}`)
      } else if (response.type === 'COACHING') {
        router.push('/coaching/athletes')
      } else {
        router.push('/coaching/team')
      }
    } catch (err: any) {
      toast.add({
        title: t.value('join_toast_failed', 'Failed to join: {message}', {
          message: serverError(err) || t.value('join_toast_unknown_error', 'Unknown error')
        }),
        color: 'error'
      })
    } finally {
      joining.value = false
    }
  }

  watchEffect(() => {
    if (
      import.meta.client &&
      !autoAcceptAttempted &&
      session.value &&
      invite.value &&
      !invite.value.isOwnInvite &&
      !invite.value.isConnected &&
      !loading.value &&
      route.query.accept === '1'
    ) {
      autoAcceptAttempted = true
      // The link alone doesn't count as consent.
      if (takePendingJoin(code.value)) void acceptJoin()
    }
  })
</script>

<template>
  <CoachJoinPage
    v-if="!loading && !error && brandedJoin"
    :coach="invite.coachJoin.coach"
    :join-page="invite.coachJoin.joinPage"
    :proof="invite.coachJoin.proof"
    :active-invite-available="invite.coachJoin.activeInviteAvailable"
    :is-connected="Boolean(invite.isConnected)"
    :session="session"
    :joining="joining"
    :invite-reserved-email="invite.email"
    :signup-url="signupUrl"
    :login-url="loginUrl"
    @join="acceptJoin"
    @log-in="rememberPendingJoin(code)"
  />

  <div v-else class="public-wrap py-10 lg:py-16">
    <div
      class="mx-auto w-full max-w-lg rounded-xl border border-default bg-default px-5 py-8 sm:p-8"
    >
      <div v-if="loading" class="flex items-center justify-center gap-3 py-8" role="status">
        <UIcon name="i-ph-circle-notch-bold" class="size-6 animate-spin text-primary" />
        <p class="text-muted">{{ t('join_checking', 'Checking invitation...') }}</p>
      </div>

      <template v-else-if="error">
        <h1 class="public-title-small">
          {{ t('join_not_found_title', 'Invitation not found') }}
        </h1>
        <p class="mt-3 text-muted">{{ error }}</p>
        <div class="mt-8 space-y-3">
          <UButton
            v-if="session"
            to="/dashboard"
            block
            size="xl"
            class="public-action"
            :label="t('join_back_to_dashboard', 'Back to dashboard')"
          />
          <template v-else>
            <UButton
              :to="localePath('/')"
              block
              size="xl"
              class="public-action"
              :label="tp('go_home')"
            />
            <UButton
              to="/login"
              color="neutral"
              variant="outline"
              block
              size="xl"
              class="public-action"
              :label="tp('log_in')"
            />
          </template>
        </div>
      </template>

      <template v-else-if="invite">
        <UAvatar
          v-if="invite.type !== 'TEAM'"
          :src="invite.image || undefined"
          :alt="invite.name"
          class="mb-5 size-16 text-xl"
        />
        <p class="text-muted">{{ inviteTitle }}</p>
        <h1 class="public-title-small mt-1 break-words">
          {{ invite.name }}
        </h1>
        <p v-if="invite.description" class="mt-3 break-words text-default">
          {{ invite.description }}
        </p>
        <p
          v-if="invite.type === 'ATHLETE_INVITE' && invite.email"
          class="mt-3 break-words text-muted"
        >
          {{
            t('join_reserved_for', 'This invitation is reserved for {email}.', {
              email: invite.email
            })
          }}
        </p>
        <ul v-if="invite.type === 'TEAM'" class="mt-4 space-y-1 text-muted">
          <li>{{ t('join_role', 'Role: {role}', { role: enumLabel(invite.role) }) }}</li>
          <li v-if="invite.groupName">
            {{ t('join_group', 'Group: {group}', { group: invite.groupName }) }}
          </li>
        </ul>

        <template v-if="invite.isOwnInvite">
          <p class="mt-3 text-default">
            {{
              invite.type === 'COACHING'
                ? t('join_own_coaching_invite')
                : t('join_own_athlete_invite')
            }}
          </p>
          <UButton
            :to="invite.type === 'COACHING' ? '/coaching/team' : '/coaching/athletes'"
            size="xl"
            block
            class="public-action mt-8"
            :label="t('join_own_open_coaching')"
          />
        </template>

        <template v-else-if="invite.isConnected">
          <p class="mt-3 text-default">
            {{
              invite.type === 'COACHING' ? t('join_connected_athlete') : t('join_connected_coach')
            }}
          </p>
          <UButton
            :to="invite.type === 'COACHING' ? '/coaching/athletes' : '/coaching/team'"
            size="xl"
            block
            class="public-action mt-8"
            :label="t('join_own_open_coaching')"
          />
        </template>

        <div v-else class="mt-8 space-y-3">
          <UButton
            size="xl"
            block
            class="public-action"
            :loading="joining"
            @click="
              () => {
                void acceptJoin()
              }
            "
          >
            {{
              session ? t('join_accept', 'Accept invitation') : t('join_login', 'Log in to join')
            }}
          </UButton>
          <p v-if="!session" class="text-center text-sm text-muted">
            {{ t('join_account_required', 'You must have a Coach Watts account to join') }}
          </p>
          <UButton
            v-if="session"
            to="/dashboard"
            color="neutral"
            variant="ghost"
            block
            size="xl"
            class="public-action"
            :label="t('join_not_now', 'Not now')"
          />
        </div>
      </template>
    </div>
  </div>
</template>
