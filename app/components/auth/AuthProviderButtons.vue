<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { AuthProvider } from '~/utils/auth-providers'

  const props = defineProps<{
    action: 'login' | 'join'
    /** The provider the browser is on its way to. */
    pending: AuthProvider | null
  }>()
  const emit = defineEmits<{ select: [provider: AuthProvider] }>()

  const { t } = useTranslate('auth')
  const config = useRuntimeConfig().public

  const providers = computed(() =>
    AUTH_PROVIDERS.filter(
      (provider) =>
        (provider !== 'apple' || Boolean(config.appleSignInEnabled)) &&
        (provider !== 'intervals' || config.intervalsOauthEnabled !== false)
    )
  )
  const icons: Partial<Record<AuthProvider, string>> = {
    apple: 'i-simple-icons-apple',
    google: 'i-simple-icons-google',
    strava: 'i-simple-icons-strava'
  }
</script>

<template>
  <div class="space-y-3">
    <UButton
      v-for="provider in providers"
      :key="provider"
      block
      size="xl"
      color="neutral"
      variant="outline"
      class="public-action"
      :loading="props.pending === provider"
      :disabled="props.pending !== null"
      @click="
        () => {
          emit('select', provider)
        }
      "
    >
      <template v-if="props.pending !== provider" #leading>
        <img
          v-if="provider === 'intervals'"
          src="/images/logos/intervals.png"
          alt=""
          width="20"
          height="20"
          decoding="async"
          class="size-5"
        />
        <UIcon
          v-else
          :name="icons[provider]!"
          class="size-5"
          :class="{ 'text-[#FC4C02]': provider === 'strava' }"
        />
      </template>
      {{ t(`${props.action}.${provider}`) }}
    </UButton>
  </div>
</template>
